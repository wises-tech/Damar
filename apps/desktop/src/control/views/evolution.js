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
    var route = kind === 'learning' ? '/api/r9/evolution/learning'
      : kind === 'replay' ? '/api/r9/evolution/replay' : '/api/r9/evolution/run';
    H.post(route, body || {}).then(function (r) {
      evo.busy = false;
      if (r && r.ok) {
        if (kind === 'run' && r.data) {
          evo.notice = 'Suite selesai: ' + (r.data.passed ?? 0) + ' lulus, ' + (r.data.failed ?? 0)
            + ' gagal, ' + (r.data.unsupported ?? 0) + ' unsupported, ' + (r.data.belum ?? 0) + ' belum.';
        } else if (kind === 'replay' && r.data) {
          var ev = r.data.event || {};
          evo.notice = 'Snapshot #' + (ev.seq ?? '-') + ' dimuat (historical only, tidak dieksekusi ulang).';
        } else if (kind === 'learning' && r.data) {
          evo.notice = r.data.learning ? 'Pembelajaran DNOI aktif.' : 'Pembelajaran DNOI dinonaktifkan.';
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
      if (kind === 'learning') {
        var learning = evo.data && evo.data.learning === true;
        act('learning', { enabled: !learning });
      } else if (kind === 'run') {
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
      + stat('Pembelajaran', d.learning ? 'Aktif' : 'Nonaktif', 'Advisory lokal', d.learning ? 'ok' : 'warn')
      + stat('Registry', String(total), 'ID terparse', '')
      + stat('Lulus sintetis', String(passed), 'Eksekusi deterministik', 'ok')
      + stat('Belum / unsupported', String(belum) + ' / ' + String(unsupported), 'Bukan klaim lulus', (belum + unsupported) ? 'warn' : 'ok')
      + '</div><div class="workspace-grid-12">';
    var controls = '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">'
      + '<button type="button" class="btn btn-sm" data-evo-action="learning">' + (d.learning ? 'Nonaktifkan pembelajaran' : 'Aktifkan pembelajaran') + '</button>'
      + '<button type="button" class="btn btn-sm" data-evo-action="run">Jalankan suite sintetis</button>'
      + '<label style="display:flex;gap:6px;align-items:center;font-size:12px;color:var(--text-secondary);">Seq <input data-evo-seq type="number" min="0" step="1" value="' + esc(live.sequence ?? 0) + '" style="width:92px;" /></label>'
      + '<button type="button" class="btn btn-sm" data-evo-action="replay">Replay snapshot</button></div>'
      + (evo.notice ? '<div class="mono" style="margin-top:8px;color:' + (evo.noticeOk ? 'var(--gold-pale)' : 'var(--crimson, #f87171)') + ';">' + esc(evo.notice) + '</div>' : '')
      + '<div class="mono" style="margin-top:10px;color:var(--text-muted);font-size:11px;line-height:1.55;">Mode: '
      + esc((d.evolution && d.evolution.mode) || 'advisory') + ' - ' + esc(reg.prior_p0_note || reg.note || '') + '</div>';
    html += H.panel('Kontrol DNOI', controls, { span: 7, badge: H.statusBadgeHtml(d.learning ? 'READY' : 'NOT_AVAILABLE', d.learning ? 'AKTIF' : 'NONAKTIF') });
    html += H.panel('Keadaan live', H.kvList([
      H.kv('Skill terpelajar', String((d.skills || []).length)),
      H.kv('Belief DNOI', String(d.beliefs ?? 0)),
      H.kv('Event live', String(live.events ?? 0)),
      H.kv('Procedure', String((live.procedures || []).length)),
      H.kv('Sequence', String(live.sequence ?? 0)),
      H.kv('Mode', String(live.mode || (d.evolution && d.evolution.mode) || 'advisory'))
    ]), { span: 5 });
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
