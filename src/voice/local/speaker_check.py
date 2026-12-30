"""Transient speaker check for mono 16 kHz Presence captures.

Media playing in the room (YouTube through the PC speakers) overlaps the
owner and pyannote labels those frames as two speakers. Rejecting every
mixed capture makes voice tasks impossible while media plays, so instead
of a hard "mixed" verdict this returns one embedding candidate per local
speaker, built only from that speaker's clean single-speaker frames. The
caller matcher in Presence picks the candidate that matches the bound
caller; media alone produces candidates that do not match the owner, and
the passive wake path still rejects mixed captures outright.
"""
import io
import threading
import wave
from pathlib import Path

import numpy as np

_lock = threading.Lock()
_models = None
_rate = 16000
_frame_step = 270  # pyannote segmentation frame step in samples at 16 kHz


def _load(directory):
    import onnxruntime as ort
    import sherpa_onnx as sherpa

    directory = Path(directory)
    opts = ort.SessionOptions()
    opts.intra_op_num_threads = 3
    segment = ort.InferenceSession(str(directory / "pyannote-segmentation-3.onnx"),
                                   opts, providers=["CPUExecutionProvider"])
    extractor = sherpa.SpeakerEmbeddingExtractor(sherpa.SpeakerEmbeddingExtractorConfig(
        model=str(directory / "3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx"),
        num_threads=3, provider="cpu"))
    return segment, extractor


def classify(labels):
    # Pyannote powerset classes 1..3 are local speaker IDs, 4..6 are pairs.
    # Each frame covers about 17 ms. Ignore isolated boundary flicker.
    counts = np.bincount(labels, minlength=7)
    if counts[4:].sum() >= 7 or sorted(counts[1:4])[1] >= 14:
        return "mixed"
    return "ok" if counts[1:4].max() >= 8 else "no-speech"


def _candidate_audio(audio, labels, offset, speaker):
    """Concatenate this speaker's clean single-speaker runs (runs of at
    least 5 frames, about 85 ms, so boundary flicker stays out)."""
    pieces = []
    run_start = None
    for i, label in enumerate(labels):
        if label == speaker and run_start is None:
            run_start = i
        if label != speaker and run_start is not None:
            if i - run_start >= 5:
                pieces.append(audio[offset + run_start * _frame_step:
                                    offset + i * _frame_step])
            run_start = None
    if run_start is not None and len(labels) - run_start >= 5:
        pieces.append(audio[offset + run_start * _frame_step:
                            offset + len(labels) * _frame_step])
    if not pieces:
        return None
    return np.concatenate(pieces)


def _embedding(extractor, speech):
    if speech is None or len(speech) < _rate // 2:
        return None
    stream = extractor.create_stream()
    stream.accept_waveform(_rate, speech)
    stream.input_finished()
    if not extractor.is_ready(stream):
        return None
    vector = np.asarray(extractor.compute(stream))
    norm = np.linalg.norm(vector)
    if not np.isfinite(norm) or norm <= 0:
        return None
    return (vector / norm).tolist()


def check(body, directory):
    global _models
    with wave.open(io.BytesIO(body), "rb") as wav:
        if (wav.getnchannels(), wav.getsampwidth(), wav.getframerate()) != (1, 2, _rate):
            raise ValueError("expected mono PCM16 16 kHz")
        if not 0 < wav.getnframes() <= 60 * _rate:
            raise ValueError("invalid duration")
        audio = np.frombuffer(wav.readframes(wav.getnframes()), "<i2").astype(np.float32) / 32768
        if len(audio) != wav.getnframes():
            raise ValueError("truncated WAV")

    with _lock:
        if _models is None:
            _models = _load(directory)
        segment, extractor = _models
        mixed = False
        overlap_frames = 0
        speech_frames = 0
        candidates = []  # (clean_seconds, embedding)
        start, stop = len(audio), 0
        # Speaker indices may be permuted between windows. Evaluate each separately.
        for offset in range(0, len(audio), 9 * _rate):
            chunk = audio[offset:offset + 10 * _rate]
            padded = np.pad(chunk, (0, 10 * _rate - len(chunk)))
            scores = segment.run(None, {segment.get_inputs()[0].name: padded[None, None, :]})
            labels = scores[0][0].argmax(-1)
            status = classify(labels)
            counts = np.bincount(labels, minlength=7)
            overlap_frames += int(counts[4:].sum())
            speech_frames += int(counts[1:].sum())
            if status == "mixed":
                mixed = True
            elif status == "ok":
                frames = np.flatnonzero(labels)
                start = min(start, offset + int(frames[0]) * _frame_step)
                stop = max(stop, offset + int(frames[-1]) * _frame_step + 991)
            # One candidate per local speaker with enough clean frames.
            # The owner talking over media is often not the dominant
            # speaker, so every candidate is returned for caller matching.
            # Pair labels (4..6) are overlap frames; their embedding still
            # tracks the louder voice, which is the owner near the mic
            # talking over room media, so they are candidates too.
            for speaker in (1, 2, 3, 4, 5, 6):
                if counts[speaker] < 30:
                    continue
                speech = _candidate_audio(audio, labels, offset, speaker)
                vector = _embedding(extractor, speech)
                if vector is not None:
                    candidates.append((len(speech) / _rate, vector))
            if offset + len(chunk) == len(audio):
                break
        if not candidates:
            if mixed:
                return {"status": "mixed"}
            if start >= stop:
                return {"status": "no-speech"}
            speech = audio[max(0, start - 1600):stop + 1600]
            vector = _embedding(extractor, speech)
            if vector is None:
                return {"status": "unavailable"}
            candidates.append((len(speech) / _rate, vector))
        if mixed:
            # Sliding windows catch the owner span even when segmentation
            # never gives a clean run. Caller matching picks the best.
            win, hop = int(1.2 * _rate), int(0.6 * _rate)
            for off in range(0, max(1, len(audio) - win + 1), hop):
                vector = _embedding(extractor, audio[off:off + win])
                if vector is not None:
                    candidates.append((1.2, vector))
        candidates.sort(key=lambda item: item[0], reverse=True)
        result = {
            "status": "ok",
            "embedding": candidates[0][1],
            "embeddings": [vector for _, vector in candidates[:16]],
            "mixed": mixed,
            "overlapRatio": round(overlap_frames / speech_frames, 3) if speech_frames else 0,
        }
        return result
