// DAMAR Control, Evolution / DNOI view. Reads the real deterministic
// registry and advisory learning state from Core. Synthetic passes are shown
// separately from unsupported/belum rows and prior P0 passes are never
// presented as freshly executed here.
(function (root) {
  'use strict';
  var evo = { data: null, error: null, loading: false, lastLoad: 0, busy: false, notice: '', noticeOk: false };
  var H = null;

  function esc(v) {
    return H ? H.escapeHtml(String(v == null ? '' : v)) : String(v == null ? '' : v);
  }

  function load() {
    if (!H || evo.loading) return;
    evo.loading = true;
    H.get('/api/r9/evolution').then(function (r) {
      evo.loading = false;
      evo.lastLoad = Date.now();
      if (r && r.ok && r.data) { evo.data = r.data; evo.error = null; }
      else evo.error = (r && r.error) || 'HTTP_UNAVAILABLE';
      if (H) H.refresh();
    });
  }

  function act(kind, body) {
    if (!H || evo.busy) return;
    evo.busy = true;
    evo.notice = 'Memproses...';
    evo.noticeOk = true;
    if (H) H.refresh();
    var route = kind === 'replay' ? '/api/r9/evolution/replay' : '/api/r9/evolution/run';
    H.post(route, body || {}).then(function (r) {
      evo.busy = false;
      if (r && r.ok) {
        if (kind === 'run' && r.data) {
          evo.notice = 'Suite selesai: ' + (r.data.passed ?? 0) + ' lulus, ' + (r.data.failed ?? 0)
            + ' gagal, ' + (r.data.unsupported ?? 0) + ' unsupported, ' + (r.data.belum ?? 0) + ' belum.';
        } else if (kind === 'replay' && r.data) {
          var ev = r.data.event || {};
          evo.notice = 'Snapshot #' + (ev.seq ?? '-') + ' dimuat (historical only, tidak dieksekusi ulang).';
        } else evo.notice = 'Aksi selesai.';
        evo.noticeOk = true;
        evo.lastLoad = 0;
      } else {
        evo.notice = 'Gagal: ' + ((r && r.error) || 'CORE_UNAVAILABLE');
        evo.noticeOk = false;
      }
      if (H) H.refresh();
      load();
    });
  }

  var bound = false;
  function bind() {
    if (bound || typeof document === 'undefined') return;
    bound = true;
    document.addEventListener('click', function (ev) {
      var el = ev.target && ev.target.closest ? ev.target.closest('[data-evo-action]') : null;
      if (!el) return;
      var kind = el.getAttribute('data-evo-action');
      if (kind === 'run') {
        act('run', {});
      } else if (kind === 'replay') {
        var input = document.querySelector('[data-evo-seq]');
        var seq = Number(input && input.value);
        if (!Number.isInteger(seq) || seq < 0) {
          evo.notice = 'Nomor urut event replay tidak valid.';
          evo.noticeOk = false;
          if (H) H.refresh();
          return;
        }
        act('replay', { seq: seq });
      }
    });
  }

  function render(helpers) {
    H = helpers;
    bind();
    if (!evo.loading && (!evo.data || Date.now() - evo.lastLoad > 15000)) load();
    var head = H.pageHeader('DAMAR MIND - EVOLUTION / DNOI', 'Evolution / DNOI',
      'Registry deterministik dan pembelajaran advisory dari Core; sintetis, bukan klaim paritas penuh.');
    if (!evo.data) {
      return head + H.panel('Evolution / DNOI', evo.error
        ? H.statusBadgeHtml('UNAVAILABLE', 'Core - ' + evo.error)
        : '<div style="font-size:12px;color:var(--text-muted);">Memuat registry dari Core...</div>', { span: 12 });
    }
    var d = evo.data;
    var reg = (d.evolution && d.evolution.registry) || {};
    var counts = (reg.counts && reg.counts.by_status) || {};
    var live = (d.evolution && d.evolution.live) || {};
    var total = (reg.counts && reg.counts.total) ?? 0;
    var passed = counts.LULUS_SINTETIS ?? 0;
    var unsupported = counts.UNSUPPORTED ?? 0;
    var belum = counts.BELUM ?? 0;
    var stat = function (title, value, sub, tone) {
      if (H.grafanaStatPanel) return H.grafanaStatPanel({ span: 3, title: title, value: value, subtitle: sub, source: 'CORE', tone: tone || '' });
      return '<div class="grafana-panel gf-span-3"><div class="grafana-head"><span class="grafana-title">' + esc(title)
        + '</span></div><div class="grafana-body"><div class="grafana-stat-value">' + esc(value)
        + '</div><div class="grafana-sub"><span>' + esc(sub) + '</span></div></div></div>';
    };
    var html = head + '<div class="grafana-grid">'
      + stat('Pembelajaran', 'Selalu aktif', 'Advisory lokal', 'ok')
      + stat('Registry', String(total), 'ID terparse', '')
      + stat('Lulus sintetis', String(passed), 'Eksekusi deterministik', 'ok')
      + stat('Belum / unsupported', String(belum) + ' / ' + String(unsupported), 'Bukan klaim lulus', (belum + unsupported) ? 'warn' : 'ok')
      + '</div><div class="workspace-grid-12">';
    var controls = '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">'
      + '<button type="button" class="btn btn-sm" data-evo-action="run">Jalankan suite sintetis</button>'
      + '<label style="display:flex;gap:6px;align-items:center;font-size:12px;color:var(--text-secondary);">Seq <input data-evo-seq type="number" min="0" step="1" value="' + esc(live.sequence ?? 0) + '" style="width:92px;" /></label>'
      + '<button type="button" class="btn btn-sm" data-evo-action="replay">Replay snapshot</button></div>'
      + (evo.notice ? '<div class="mono" style="margin-top:8px;color:' + (evo.noticeOk ? 'var(--gold-pale)' : 'var(--crimson, #f87171)') + ';">' + esc(evo.notice) + '</div>' : '')
      + '<div class="mono" style="margin-top:10px;color:var(--text-muted);font-size:11px;line-height:1.55;">Mode: '
      + esc((d.evolution && d.evolution.mode) || 'advisory') + ' - ' + esc(reg.prior_p0_note || reg.note || '') + '</div>';
    html += H.panel('Kontrol DNOI', controls, { span: 7, badge: H.statusBadgeHtml('READY', 'SELALU AKTIF') });
    html += H.panel('Keadaan live', H.kvList([
      H.kv('Skill terpelajar', String((d.skills || []).length)),
      H.kv('Belief DNOI', String(d.beliefs ?? 0)),
      H.kv('Pengalaman Simbion', String(d.continual?.episodes ?? 'Tidak tersedia')),
      H.kv('Perlu pemeriksaan', String(d.continual?.unknown ?? '—')),
      H.kv('Artefak diperiksa', String(d.continual?.artifact_reviews ?? '—')),
      H.kv('Bukti bertentangan', String(d.continual?.artifact_conflicts ?? '—')),
      H.kv('Tahap keterampilan', (d.continual?.releases?.heads || []).map(x => H.escapeHtml(x.skill + ' · ' + x.stage)).join(', ') || '—'),
      H.kv('Event live', String(live.events ?? 0)),
      H.kv('Procedure', String((live.procedures || []).length)),
      H.kv('Sequence', String(live.sequence ?? 0)),
      H.kv('Mode', String(live.mode || (d.evolution && d.evolution.mode) || 'advisory'))
    ]), { span: 5 });
    var agenda = d.continual?.autonomy;
    var mind = d.continual?.mind;
    var world = d.continual?.world;
    if (world) {
      html += H.panel('Penjelajahan internet', H.table(
        ['Catatan publik', 'Hasil lanjutan', 'Sumber berikutnya', 'Jadwal', 'Status'],
        [[Number(world.count || 0), Number(world.related || 0), esc(world.next || 'Wikipedia'),
          world.due ? esc(new Date(world.due).toLocaleString('id-ID')) : 'Saat senggang',
          esc(({ new: 'Belum membaca', reading: 'Membaca', stored: 'Tersimpan', no_evidence: 'Menunggu bukti baru' })[world.status] || '—')]],
        ''), { span: 12, flush: true });
    }
    if (mind?.discovery?.domains) {
      var objectives = { recover: 'Pulihkan hasil', resolve_uncertainty: 'Lengkapi bukti',
        generalize: 'Uji variasi baru', calibrate: 'Ukur prediksi', reduce_bias: 'Kurangi bias', monitor: 'Pantau' };
      var discovered = mind.discovery.domains.map(function (item) {
        return [esc(item.domain), esc(objectives[item.objective] || '—'), esc(item.progress + ' / ' + item.target),
          Number(item.variants), item.scored ? Number(item.ece).toFixed(3) : '—', esc(item.probe)];
      });
      html += H.panel('Bidang yang ditemukan dari pengalaman',
        H.table(['Format dan kemampuan', 'Tujuan', 'Kemajuan', 'Variasi', 'Galat kalibrasi', 'Pemeriksa'],
          discovered, 'Menunggu hasil alat yang terverifikasi.'), { span: 12, flush: true });
    }
    if (mind?.available) {
      var domains = Object.entries(mind.domains || {}).map(function ([domain, x]) {
        var next = (x.next || []).map(p => Math.round(p * 100) + '%');
        return [esc(domain), esc(x.n), esc(x.n ? next.join(' / ') : 'Belum ada bukti'),
          esc(x.practice ? x.practice.passed + ' / 3' : '—'),
          esc(x.practice ? new Date(x.practice.due).toLocaleDateString('id-ID') : '—')];
      });
      html += H.panel('Kognisi V9 · ' + (mind.goal ? 'Latihan berikutnya ' + esc(mind.goal.domain) : 'Menunggu jadwal'),
        H.table(['Bidang', 'Sampel', 'Perkiraan lulus / gagal / belum pasti', 'Latihan sintetis', 'Tinjau'], domains, 'Belum ada pengamatan.'),
        { span: 12, flush: true });
    }
    if (agenda) {
      var states = { inspect: 'Perlu bukti', practice: 'Perlu latihan', monitor: 'Dipantau', met: 'Target tercapai' };
      var goals = (agenda.goals || []).map(function (g) {
        return [esc(g.domain), esc(states[g.state] || g.state), esc(g.progress + ' / ' + g.target),
          esc(g.probe), esc(new Date(g.due).toLocaleDateString('id-ID'))];
      });
      html += H.panel('Tujuan belajar · ' + Number(agenda.active) + ' aktif',
        H.table(['Bidang', 'Status', 'Cek lanjutan', 'Alat pemeriksaan', 'Tinjau'], goals,
          'Belum ada kesenjangan bukti yang memerlukan tindak lanjut.'), { span: 12, flush: true });
      var practice = (agenda.practice || []).map(function (p) {
        return [esc(p.track), esc(p.stage + ' / 4'), esc(p.failures), esc(new Date(p.next_due).toLocaleString('id-ID'))];
      });
      html += H.panel('Latihan sintetis · hari 0, 1, 7 dan 30',
        H.table(['Bidang', 'Tahap lulus', 'Gagal', 'Jadwal berikutnya'], practice,
          'Menunggu waktu luang Core.'), { span: 7, flush: true });
      var checks = (agenda.workflows || []).map(function (f) {
        return [esc(f.from + ' → ' + f.to), esc(f.turns), esc(f.probe)];
      });
      html += H.panel('Pola pemeriksaan lintas aplikasi',
        H.table(['Urutan', 'Giliran', 'Saran'], checks, 'Menunggu tiga giliran berbeda dengan bukti cocok.'),
        { span: 5, flush: true });
    }
    var nonpass = Array.isArray(reg.nonpass) ? reg.nonpass : [];
    var rows = nonpass.map(function (r) {
      return [esc(r.id), esc(r.group), esc(r.status), esc(r.reason || '')];
    });
    html += H.panel('Skenario belum lulus (' + nonpass.length + ')',
      H.table(['ID', 'Grup', 'Status', 'Alasan'], rows, 'Tidak ada skenario UNSUPPORTED atau BELUM.'),
      { span: 12, flush: true });
    var procs = Array.isArray(live.procedures) ? live.procedures : [];
    var procText = procs.length ? procs.map(function (p) {
      return '<div class="mono" style="padding:4px 0;border-bottom:1px solid var(--border);">' + esc(p.id || '-')
        + ' - v' + esc(p.version ?? '-') + ' - ' + (p.active ? 'aktif' : 'nonaktif')
        + ' - trial ' + esc(p.trials ?? 0) + ' - mismatch ' + esc(p.mismatches ?? 0) + '</div>';
    }).join('') : '<div style="font-size:12px;color:var(--text-muted);">Belum ada procedure tervalidasi. Procedure muncul dari observasi tool nyata di Core.</div>';
    html += H.panel('Procedure live', procText, { span: 12 });
    return html + '</div>';
  }

  var def = {
    label: 'Evolution / DNOI',
    group: 'Damar Mind',
    icon: '<path d="M12 2v4m0 12v4M4.9 4.9l2.8 2.8m8.6 8.6l2.8 2.8M2 12h4m12 0h4M4.9 19.1l2.8-2.8m8.6-8.6l2.8-2.8"/><circle cx="12" cy="12" r="3"/>',
    render: render
  };
  if (root.DamarControl && root.DamarControl.registerView) root.DamarControl.registerView('evolution', def);
  if (typeof module !== 'undefined' && module.exports) module.exports = { def: def, state: evo };
})(typeof window !== 'undefined' ? window : globalThis);
