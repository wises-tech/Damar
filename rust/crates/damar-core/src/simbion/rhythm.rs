//! PCM-only controller for a private offline arena. Uses the dedicated audio
//! pipe of a child we launched. No mixer, desktop, global input or game state.
#[derive(Default)]
pub(super) struct Onsets {
    last: Option<u64>,
    interval: Option<u64>,
    count: u64,
}
impl Onsets {
    pub(super) fn detect(
        &mut self,
        now: u64,
        pcm: &[i16],
        game_source: bool,
    ) -> Option<(u64, Option<u64>)> {
        if !game_source
            || pcm.len() != 32
            || pcm.iter().filter(|x| x.unsigned_abs() > 10000).count() < 8
        {
            return None;
        }
        if let Some(t) = self.last {
            let d = now.checked_sub(t)?;
            if d < 180000 {
                return None;
            }
            self.interval = if d < 900000 { Some(d) } else { None };
        }
        self.last = Some(now);
        self.count += 1;
        Some((self.count, self.interval.map(|v| now + v)))
    }
}
#[test]
fn quiet_and_foreign_sources() {
    let mut o = Onsets::default();
    assert_eq!(o.detect(0, &[0; 32], true), None);
    assert_eq!(o.detect(0, &[20000; 32], false), None);
    assert_eq!(o.detect(1, &[20000; 32], true), Some((1, None)));
    assert_eq!(o.detect(2, &[20000; 32], true), None);
    assert_eq!(
        o.detect(500001, &[20000; 32], true),
        Some((2, Some(1000001)))
    );
    assert_eq!(o.detect(2500001, &[20000; 32], true), Some((3, None)));
}
