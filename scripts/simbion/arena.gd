# Offline game. The player receives PCM only. Ground truth is written on exit.
extends SceneTree
var player := AudioStreamPlayer.new()
var epoch := 0
var deadline := 350000
var tick := 0
var beat := 0
var last_input := ""
var pending := []
var scored := []
var target_count := 128
var variable := false
var active := false
var score := 0
var combo := 0
var channel := ""
var rng := RandomNumberGenerator.new()
func _initialize():
    var args = OS.get_cmdline_user_args()
    channel = args[0]
    target_count = int(args[1])
    variable = args[2] == "ramp"
    rng.seed = int(args[3])
    root.add_child(player)
    var sound = AudioStreamWAV.new()
    sound.mix_rate = 8000
    sound.format = AudioStreamWAV.FORMAT_16_BITS
    var audio = PackedByteArray()
    audio.resize(160)
    for k in 80:
        audio.encode_s16(k*2, int(sin(k*0.37)*20000))
    sound.data = audio
    player.stream = sound
    epoch = Time.get_ticks_usec()
    active = true

func _process(_delta):
    if not active:
        return false
    var now = Time.get_ticks_usec()-epoch
    # Use the scene clock. Never send the planned target or labels to the player.
    if now >= tick:
        tick = now + 4000
        var wave = PackedByteArray()
        wave.resize(64)
        var onset = now >= deadline and beat < target_count
        if onset:
            player.play()
            pending.append(now)
            beat += 1
            var ramp = clampf((beat-8.0)/48, 0.0, 1.0) if variable else 0.0
            deadline += roundi(60000000.0/(120.0+12*ramp))
        for k in 32:
            var sample = rng.randi_range(-900,900)
            if onset:
                sample += player.stream.data.decode_s16(k*2)
            wave.encode_s16(k*2, sample)
        print("pcm ",wave.hex_encode())
    if FileAccess.file_exists(channel+"/input"):
        var press = FileAccess.get_file_as_string(channel+"/input")
        if press.is_valid_int() and press != last_input:
            last_input = press
            var event := InputEventAction.new()
            event.action = &"ui_accept"
            event.pressed = true
            Input.parse_input_event(event)
            Input.flush_buffered_events()
            if Input.is_action_pressed("ui_accept"):
                var applied = Time.get_ticks_usec()-epoch
                var intended = pending.pop_front() if pending.size() else -1
                var hit = intended >= 0 and abs(applied-intended) <= 20000
                combo = combo+1 if hit else 0
                if hit:
                    score += 100+mini(combo,10)
                scored.append([intended,applied,hit,score])
                if target_count >= 3600 and scored.size() % 120 == 0:
                    var checkpoint = FileAccess.open(channel+"/progress.json", FileAccess.WRITE)
                    checkpoint.store_string(JSON.stringify({"events":scored,"elapsed_us":now}))
                    checkpoint.close()
            event = event.duplicate()
            event.pressed = false
            Input.parse_input_event(event)
            Input.flush_buffered_events()
    if beat == target_count and now > deadline:
        active = false
        var out = FileAccess.open(channel+"/truth.json",FileAccess.WRITE)
        out.store_string(JSON.stringify({"beats":beat,"unanswered":pending,"events":scored,"score":score,"duration_us":now}))
        out.close()
        quit()
    return false
