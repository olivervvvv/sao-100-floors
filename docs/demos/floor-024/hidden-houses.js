// Which pieces of the town are wholly behind houses, as seen from the streets. The ground is divided into squares; for each square the
// pieces that can be seen from it are looked up once, a little every frame. A piece is left out only when it can be seen neither from the
// camera's square nor from the eight round it, so it is back in the picture before the camera comes round the corner. While a square is
// not finished, everything is drawn. Plain numbers, no three.js; `blocked` says whether a house stands between two points.

const square = 4, storey = 3, highest = 12;

/** Points round a box, a little outside it: none of them in sight means the thing itself is not. */
export function outside({min,max}, room = .5) {
  const [x0,x1,z0,z1] = [min.x-room,max.x+room,min.z-room,max.z+room], x = (x0+x1)/2, z = (z0+z1)/2;
  const round = y => [[x0,z0],[x1,z0],[x1,z1],[x0,z1],[x,z0],[x1,z],[x,z1],[x0,z]].map(([a,b]) => [a,y,b]);
  return [[x,max.y+room,z],...round(max.y+room),...round(Math.min(max.y,min.y+1.5))];
}

/**
 * `boxes` are {min, max}; `ms` is the time a frame may spend. `update(eye)` gives a list of 0 and 1 (1: hidden), or null when everything
 * is to be drawn. The same list object comes back as long as nothing changes.
 */
export function createHidden(blocked, boxes, {ms = 1.2, now = () => performance.now()} = {}) {
  const points = boxes.map(box => outside(box)), squares = new Map();
  const reach = 250, bounds = boxes.reduce((b,{min,max}) => [Math.min(b[0],min.x),Math.max(b[1],max.x),Math.min(b[2],min.z),Math.max(b[3],max.z)],[Infinity,-Infinity,Infinity,-Infinity]);
  let shown = null, last = '';
  function place(ix, level, iz, eye) {
    const key = ix+','+level+','+iz;
    let s = squares.get(key);
    if (!s) {
      const covered = (x,y,z) => blocked(x,y,z,x,y+60,z), y = (level+1)*storey;
      // The camera's own square is looked at from the camera, its neighbours from their middle; inside a house there is nothing to see.
      const at = [[eye.x,y,eye.z],[(ix+.5)*square,y,(iz+.5)*square]].slice(eye.own ? 0 : 1).find(p => !covered(...p));
      squares.set(key,s = {at,seen:at ? new Uint8Array(boxes.length) : null,next:at ? 0 : boxes.length});
    }
    return s;
  }
  function work(s, until) {
    while (s.next < boxes.length) {
      const i = s.next++;
      s.seen[i] = Number(points[i].some(p => !blocked(...s.at,...p)));
      if (now() > until) return false;
    }
    return true;
  }
  return {
    squares,
    update(eye) {
      if (eye.y > highest || eye.x < bounds[0]-reach || eye.x > bounds[1]+reach || eye.z < bounds[2]-reach || eye.z > bounds[3]+reach) { last = ''; return shown = null; }
      const ix = Math.floor(eye.x/square), iz = Math.floor(eye.z/square), level = Math.max(0,Math.floor(eye.y/storey)), until = now()+ms;
      const key = [ix,level,iz].join();
      if (key === last) return shown;
      const near = [];
      let done = true;
      for (const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
        const s = place(ix+dx,level,iz+dz,{x:eye.x,z:eye.z,own:!dx && !dz});
        near.push(s);
        if (done) done = work(s,until);
      }
      if (!done) return shown = null;
      last = key;
      const eyes = near.filter(s => s.seen);
      return shown = eyes.length < 3 ? null : Uint8Array.from(boxes,(_,i) => Number(!eyes.some(s => s.seen[i])));
    }
  };
}
