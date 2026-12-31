# Generator media Damar, paket image video 3D

Satu paket multimodal, tiap generator modelnya sendiri, Wises otak komandonya.

- Text to image: SD-Turbo lokal CPU, endpoint POST /api/media/image/job
- Image to video: Wan 2.2, LTX-Video, SVD, POST /api/media/video/job
- Text to video: Wan 2.2 TI2V-5B, Wan 2.2 T2V-A14B, LTX-Video,
  CogVideoX-5B, POST /api/media/text-to-video/job
- Image to 3D dan procedural 3D: POST /api/wises/3d/job
- Status semua backend media: GET /api/media/status
- Daftar job: GET /api/media/jobs, detail GET /api/media/job/<id>,
  unduh hasil GET /api/media/output/<id>.mp4

Contoh text to video:

    {"prompt":"orb api emas melayang di hutan malam, kamera bergerak pelan",
     "backend":"auto","duration_sec":5,"fps":24,
     "width":1280,"height":720,"seed":42}

Auto memilih wan22-ti2v-5b. Syarat jujur per backend ada di status,
termasuk VRAM minimal dan lisensi. Di PC tanpa NVIDIA, job video
ditolak jujur 503 MEDIA_BACKEND_UNAVAILABLE, termasuk backend auto,
bukan antre mati yang tidak dieksekusi siapa pun. Tidak ada video
zoom foto palsu.

Worker text to video: worker_t2v.py, kontraknya

    worker_t2v.py --backend <id> --prompt <text> --output <mp4>
      --duration-sec <n> --fps <n> --width <n> --height <n> --seed <n>

Pasang di mesin GPU saja: bash install-t2v.sh, lalu set env
DAMAR_MEDIA_<BACKEND>_CMD ke path worker_t2v.py, contoh
DAMAR_MEDIA_WAN22_TI2V_5B_CMD. Damar menjalankan worker hanya bila
VRAM terdeteksi cukup, memvalidasi MP4 dari header ftyp sebelum job
dinyatakan completed, timeout DAMAR_MEDIA_WORKER_TIMEOUT_S default
3600 detik.

Catatan lisensi: Wan 2.2 Apache-2.0. LTX-Video lisensi open weights
dengan syarat pendapatan. CogVideoX-5B lisensi CogVideoX, komersial
wajib registrasi. Baca lisensi asli sebelum rilis komersial.
