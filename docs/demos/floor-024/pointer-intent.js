// Tells a click from a camera drag. Holding for 40 ms raises the arm, releasing within 250 ms confirms
// the attack, and 6 px of movement or a longer hold leaves the press to the camera.
const raise = 40, confirm = 250, reach = 6;

// send(phase) answers like dispatch, look(dx,dy) turns the camera, later(run,ms) returns its own cancel.
export function createIntent({ send, look, later }) {
  let press;
  function start(p) {
    // A refused press, for instance while a confirmed attack waits, never becomes an attack.
    p.attack = send('start') === 'accepted' ? 'raised' : 'none';
  }
  function end(p, phase) {
    if (p.attack === 'raised') send(phase);
    p.attack = 'none';
  }
  function cancel() {
    const p = press;
    if (!p) return;
    press = undefined;
    for (const stop of p.timers) stop();
    end(p,'cancel');
  }
  function move(x, y, time) {
    const p = press;
    if (!p) return;
    const dx = x-p.x, dy = y-p.y;
    // A small shake turns the camera only once the press itself, by its time stamps, has been held too long for a click.
    const holding = p.turning || p.held && !(time-p.time <= confirm);
    if (Math.hypot(dx,dy) < (holding ? 1e-3 : reach)) return;
    if (!p.turning) {
      p.turning = true;
      end(p,'cancel');
    }
    p.x = x;
    p.y = y;
    look(dx,dy);
  }
  return {
    down(x, y, time) {
      cancel();
      const p = press = {x,y,time,attack:'new',turning:false,held:false};
      p.timers = [
        later(() => { if (p.attack === 'new') start(p); },raise),
        later(() => {
          p.held = true;
          const lost = p.attack === 'raised';
          end(p,'cancel');
          if (lost) p.attack = 'lowered';
        },confirm+1)
      ];
    },
    move,
    up(x, y, time) {
      move(x,y,time);
      const p = press;
      if (!p) return;
      // Events can run before a late timer, so the time stamps decide.
      if (time-p.time > confirm) return cancel();
      // After a stall the timer may have lowered the arm of a click that was short after all.
      if (p.attack === 'new' || p.attack === 'lowered') start(p);
      end(p,'stop');
      cancel();
    },
    cancel
  };
}
