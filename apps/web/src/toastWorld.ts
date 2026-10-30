import * as THREE from 'three';

/**
 * French Toast's world: a breakfast table floating in a pink-and-navy space
 * sky. A giant plate of French toast sits on a gingham tablecloth, a UFO
 * hovers overhead and breakfast food drifts in orbit. Everything is flat-
 * shaded vertex colour and rendered tiny, then upscaled with hard pixels.
 */

/** Sky colour per phase. */
const PHASE_SKY: Record<string, number> = {
  hint: 0x5a3a8c,
  guess: 0xff9ab8,
  steal: 0xc8304a,
  reveal: 0xffc46a,
  gameOver: 0xffb35c,
};
const DEFAULT_SKY = 0xf28cae;
/** Phases where the UFO shines its tractor beam on the toast. */
const BEAM_PHASES = new Set(['guess', 'steal']);

function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

/** Colour each triangle separately (with a little jitter) for the faceted look. */
function paint(geo: THREE.BufferGeometry, color: (normal: THREE.Vector3, centre: THREE.Vector3, i: number) => THREE.ColorRepresentation, jitter = 0.06, rand = Math.random) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const colors = new Float32Array(pos.count * 3);
  const n = new THREE.Vector3();
  const c = new THREE.Vector3();
  const col = new THREE.Color();
  for (let i = 0; i < pos.count; i += 3) {
    n.set(0, 0, 0);
    c.set(0, 0, 0);
    for (let k = 0; k < 3; k++) {
      n.x += nor.getX(i + k);
      n.y += nor.getY(i + k);
      n.z += nor.getZ(i + k);
      c.x += pos.getX(i + k) / 3;
      c.y += pos.getY(i + k) / 3;
      c.z += pos.getZ(i + k) / 3;
    }
    n.normalize();
    col.set(color(n, c, i / 3)).offsetHSL(0, 0, (rand() - 0.5) * jitter);
    for (let k = 0; k < 3; k++) col.toArray(colors, (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

const solid = (geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, jitter = 0.06, rand = Math.random) =>
  paint(geo, () => color, jitter, rand);

const vc = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
const vcBright = new THREE.MeshBasicMaterial({ vertexColors: true });

/** Bread-slice outline: square bottom, puffy rounded top. */
function breadShape() {
  const s = new THREE.Shape();
  s.moveTo(-1.6, -1.8);
  s.lineTo(1.6, -1.8);
  s.lineTo(1.6, 0.6);
  s.bezierCurveTo(2.4, 0.9, 2.3, 2.4, 1.0, 2.3);
  s.bezierCurveTo(0.5, 2.7, -0.5, 2.7, -1.0, 2.3);
  s.bezierCurveTo(-2.3, 2.4, -2.4, 0.9, -1.6, 0.6);
  s.lineTo(-1.6, -1.8);
  return s;
}

function makeToastSlice(rand: () => number) {
  const geo = new THREE.ExtrudeGeometry(breadShape(), { depth: 0.5, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 1, curveSegments: 6 });
  geo.translate(0, 0, -0.25);
  // Faces pointing out of the slice are golden; the edges are crust.
  const painted = paint(
    geo,
    (n) => {
      if (Math.abs(n.z) > 0.8) return rand() < 0.18 ? 0xc9731f : rand() < 0.5 ? 0xf0a640 : 0xe8973a;
      return 0x8a3d12;
    },
    0.08,
    rand,
  );
  const mesh = new THREE.Mesh(painted, vc);
  mesh.rotation.x = -Math.PI / 2;
  return mesh;
}

function makeUfo() {
  const ufo = new THREE.Group();
  const saucer = new THREE.Mesh(solid(new THREE.SphereGeometry(2.4, 12, 6).scale(1, 0.28, 1), 0xc9cfe0, 0.12), vc);
  const rim = new THREE.Mesh(solid(new THREE.TorusGeometry(2.3, 0.18, 4, 16).rotateX(Math.PI / 2), 0x6d7590, 0.1), vc);
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(1.1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshLambertMaterial({ color: 0x9be7ff, transparent: true, opacity: 0.75, flatShading: true }),
  );
  dome.position.y = 0.35;
  // A little pilot under the glass.
  const pilot = new THREE.Mesh(solid(new THREE.IcosahedronGeometry(0.5, 0), 0x5fd3a0, 0.15), vc);
  pilot.position.y = 0.55;
  const lights: THREE.Mesh[] = [];
  const LIGHT_COLORS = [0xff5d8f, 0xffe27a, 0x5fd3b8, 0xff8a2a];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const light = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshBasicMaterial({ color: LIGHT_COLORS[i % 4]! }));
    light.position.set(Math.cos(a) * 2.3, -0.05, Math.sin(a) * 2.3);
    lights.push(light);
    ufo.add(light);
  }
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.6, 3.6, 8, 10, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x9effe0, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending }),
  );
  beam.position.y = -4.2;
  ufo.add(saucer, rim, dome, pilot, beam);
  return { ufo, lights, beam };
}

/** Breakfast that floats around the table. */
function makeFloater(kind: number, rand: () => number) {
  const g = new THREE.Group();
  switch (kind % 5) {
    case 0: {
      // strawberry
      const berry = new THREE.Mesh(solid(new THREE.ConeGeometry(0.55, 1.1, 6).rotateX(Math.PI), 0xe8304a, 0.12, rand), vc);
      const leaf = new THREE.Mesh(solid(new THREE.ConeGeometry(0.5, 0.25, 5), 0x3fae4a, 0.1, rand), vc);
      leaf.position.y = 0.6;
      g.add(berry, leaf);
      break;
    }
    case 1: {
      // fried egg
      const white = new THREE.Mesh(solid(new THREE.CylinderGeometry(1, 1.05, 0.14, 9), 0xfff8ec, 0.05, rand), vc);
      const yolk = new THREE.Mesh(solid(new THREE.SphereGeometry(0.38, 6, 4).scale(1, 0.6, 1), 0xffc21a, 0.08, rand), vc);
      yolk.position.y = 0.12;
      g.add(white, yolk);
      break;
    }
    case 2: {
      // blueberry cluster
      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(solid(new THREE.IcosahedronGeometry(0.32, 0), 0x3a4fb8, 0.15, rand), vc);
        b.position.set(Math.cos(i * 2.1) * 0.35, Math.sin(i * 1.3) * 0.2, Math.sin(i * 2.1) * 0.35);
        g.add(b);
      }
      break;
    }
    case 3: {
      // coffee mug
      const mug = new THREE.Mesh(solid(new THREE.CylinderGeometry(0.5, 0.45, 0.9, 8), 0x5fd3b8, 0.1, rand), vc);
      const handle = new THREE.Mesh(solid(new THREE.TorusGeometry(0.28, 0.08, 4, 8), 0x5fd3b8, 0.1, rand), vc);
      handle.position.x = 0.55;
      const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.44, 8).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x4a2410 }));
      coffee.position.y = 0.4;
      g.add(mug, handle, coffee);
      break;
    }
    default: {
      // syrup bottle
      const bottle = new THREE.Mesh(solid(new THREE.CylinderGeometry(0.42, 0.5, 1.3, 7), 0xb8561b, 0.1, rand), vc);
      const label = new THREE.Mesh(solid(new THREE.CylinderGeometry(0.52, 0.52, 0.5, 7), 0xfff4dc, 0.04, rand), vc);
      const cap = new THREE.Mesh(solid(new THREE.CylinderGeometry(0.18, 0.25, 0.4, 6), 0xff5d8f, 0.08, rand), vc);
      cap.position.y = 0.85;
      g.add(bottle, label, cap);
    }
  }
  return g;
}

export function buildToastWorld() {
  const group = new THREE.Group();
  const rand = rng(2026);

  // Sky dome: navy overhead fading to a tintable horizon.
  const skyGeo = new THREE.SphereGeometry(120, 16, 10);
  const skyColors = new Float32Array(skyGeo.getAttribute('position').count * 3);
  skyGeo.setAttribute('color', new THREE.BufferAttribute(skyColors, 3));
  const sky = new THREE.Mesh(skyGeo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false }));
  group.add(sky);

  const starGeo = new THREE.BufferGeometry();
  const starPos = new Float32Array(240 * 3);
  for (let i = 0; i < 240; i++) {
    const t = rand() * Math.PI * 2;
    const p = 0.25 + rand() * 1.2;
    starPos.set([Math.cos(t) * Math.cos(p) * 100, Math.sin(p) * 100, Math.sin(t) * Math.cos(p) * 100], i * 3);
  }
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ color: 0xfff4dc, size: 2, sizeAttenuation: false, fog: false, transparent: true }));
  group.add(stars);

  // A ringed planet hanging in the sky, like a giant pancake.
  const planet = new THREE.Group();
  planet.add(new THREE.Mesh(solid(new THREE.IcosahedronGeometry(7, 1), 0xffb35c, 0.14, rand), vcBright));
  const ring = new THREE.Mesh(solid(new THREE.RingGeometry(9, 12, 18), 0xff5d8f, 0.1, rand), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  ring.rotation.x = Math.PI / 2.4;
  planet.add(ring);
  planet.position.set(-55, 38, -70);
  group.add(planet);

  // Gingham tablecloth.
  const cloth = new THREE.PlaneGeometry(140, 140, 28, 28);
  cloth.rotateX(-Math.PI / 2);
  const gp = cloth.getAttribute('position');
  for (let i = 0; i < gp.count; i++) {
    const r = Math.hypot(gp.getX(i), gp.getZ(i));
    if (r > 14) gp.setY(i, Math.sin(gp.getX(i) * 0.3) * Math.cos(gp.getZ(i) * 0.25) * Math.min(1.6, (r - 14) * 0.06));
  }
  const clothPainted = paint(
    cloth,
    (_n, c) => {
      const cx = Math.floor((c.x + 70) / 5);
      const cz = Math.floor((c.z + 70) / 5);
      return (cx + cz) % 2 === 0 ? 0xff7aa2 : cx % 2 === 0 ? 0xfff4dc : 0xffc3d4;
    },
    0.04,
    rand,
  );
  group.add(new THREE.Mesh(clothPainted, vc));

  // The plate.
  const platePts = [
    new THREE.Vector2(0, 0.05),
    new THREE.Vector2(5.4, 0.05),
    new THREE.Vector2(6.6, 0.35),
    new THREE.Vector2(7.2, 0.7),
    new THREE.Vector2(7.0, 0.8),
    new THREE.Vector2(5.6, 0.3),
    new THREE.Vector2(0, 0.3),
  ];
  const plate = new THREE.Mesh(paint(new THREE.LatheGeometry(platePts, 18), (n) => (n.y > 0.9 ? 0xfdfaf2 : 0xd8e6f2), 0.04, rand), vc);
  group.add(plate);

  // Syrup puddle on the plate.
  const puddle = new THREE.Mesh(solid(new THREE.CircleGeometry(3.6, 11).rotateX(-Math.PI / 2), 0xa8480f, 0.1, rand), new THREE.MeshLambertMaterial({ vertexColors: true }));
  puddle.position.set(0.6, 0.32, 0.4);
  group.add(puddle);

  // A stack of two slices, slightly askew, with butter and syrup drips.
  const stack = new THREE.Group();
  const bottom = makeToastSlice(rand);
  bottom.position.y = 0.75;
  bottom.rotation.z = 0.3;
  const top = makeToastSlice(rand);
  top.position.y = 1.55;
  top.rotation.z = -0.25;
  const butter = new THREE.Mesh(solid(new THREE.BoxGeometry(1.1, 0.4, 1.1), 0xffe27a, 0.08, rand), vc);
  butter.position.set(0.1, 2.05, -0.2);
  butter.rotation.y = 0.5;
  stack.add(bottom, top, butter);
  for (let i = 0; i < 6; i++) {
    const a = rand() * Math.PI * 2;
    const drip = new THREE.Mesh(solid(new THREE.CapsuleGeometry(0.16, 0.5 + rand() * 0.6, 2, 5), 0x9a3c0c, 0.1, rand), vc);
    drip.position.set(Math.cos(a) * 1.9, 1.2, Math.sin(a) * 1.9);
    stack.add(drip);
  }
  group.add(stack);

  const { ufo, lights, beam } = makeUfo();
  group.add(ufo);

  const floaters: { mesh: THREE.Group; a: number; r: number; y: number; spin: number; speed: number }[] = [];
  for (let i = 0; i < 26; i++) {
    const mesh = makeFloater(i, rand);
    const s = 0.9 + rand() * 1.3;
    mesh.scale.setScalar(s);
    const f = { mesh, a: rand() * Math.PI * 2, r: 16 + rand() * 26, y: 4 + rand() * 16, spin: rand() * 6, speed: (rand() - 0.5) * 0.08 };
    floaters.push(f);
    group.add(mesh);
  }

  const sun = new THREE.PointLight(0xffe6c0, 40, 60, 1.4);
  sun.position.set(0, 12, 0);
  group.add(sun);

  const tint = new THREE.Color(DEFAULT_SKY);
  const target = new THREE.Color();
  const zenith = new THREE.Color(0x1d3a5f);
  const tmp = new THREE.Color();
  const skyPos = skyGeo.getAttribute('position');

  return {
    group,
    /** Animates the world; returns the fog/horizon colour to use this frame. */
    update(t: number, phase: string | undefined, k: number) {
      tint.lerp(target.set((phase && PHASE_SKY[phase]) ?? DEFAULT_SKY), k);
      for (let i = 0; i < skyPos.count; i++) {
        const h = Math.max(0, skyPos.getY(i) / 120);
        tmp.copy(tint).lerp(zenith, Math.min(1, h * 1.6)).toArray(skyColors, i * 3);
      }
      skyGeo.getAttribute('color').needsUpdate = true;
      (stars.material as THREE.PointsMaterial).opacity = 0.5 + Math.sin(t * 3) * 0.3;

      stack.rotation.y = t * 0.15;
      butter.scale.y = 1 + Math.sin(t * 1.5) * 0.08;
      planet.rotation.y = t * 0.05;

      ufo.position.set(Math.sin(t * 0.4) * 1.2, 10 + Math.sin(t * 1.3) * 0.5, Math.cos(t * 0.3) * 1.2);
      ufo.rotation.y = t * 0.8;
      ufo.rotation.z = Math.sin(t * 0.9) * 0.06;
      lights.forEach((l, i) => (l.visible = Math.floor(t * 6 + i) % 3 !== 0));
      const beamOn = phase !== undefined && BEAM_PHASES.has(phase);
      const mat = beam.material as THREE.MeshBasicMaterial;
      mat.opacity += ((beamOn ? 0.28 + Math.sin(t * 14) * 0.05 : 0) - mat.opacity) * k * 3;
      if (phase === 'steal') mat.color.setHex(Math.floor(t * 4) % 2 ? 0xff5d5d : 0xffe27a);
      else mat.color.setHex(0x9effe0);

      for (const f of floaters) {
        f.a += f.speed * 0.02;
        f.mesh.position.set(Math.cos(f.a) * f.r, f.y + Math.sin(t + f.spin) * 0.8, Math.sin(f.a) * f.r);
        f.mesh.rotation.set(t * 0.3 + f.spin, t * 0.5 + f.spin, 0);
      }
      return tint;
    },
  };
}

function shade(hex: string, amount: number) {
  return new THREE.Color(hex).offsetHSL(0, 0, amount);
}

/** A little low-poly alien in the player's colour: squashy body, two eyes and an antenna. */
export function makeAlienFigure(color: string) {
  const group = new THREE.Group();
  const body = new THREE.Group();
  const blob = new THREE.Mesh(solid(new THREE.IcosahedronGeometry(0.85, 1).scale(1, 0.9, 1), color, 0.14), vc);
  blob.position.y = 0.85;
  const belly = new THREE.Mesh(solid(new THREE.IcosahedronGeometry(0.5, 0).scale(1, 0.8, 0.5), shade(color, 0.18), 0.08), vc);
  belly.position.set(0, 0.6, 0.55);
  const eyeWhite = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const pupilMat = new THREE.MeshBasicMaterial({ color: 0x1d1408 });
  for (const x of [-0.3, 0.3]) {
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.36, 0.1), eyeWhite);
    eye.position.set(x, 1.12, 0.76);
    const pupil = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.2, 0.06), pupilMat);
    pupil.position.set(x + 0.04, 1.1, 0.82);
    body.add(eye, pupil);
  }
  const stalk = new THREE.Mesh(solid(new THREE.CylinderGeometry(0.05, 0.07, 0.6, 4), shade(color, -0.15), 0.05), vc);
  stalk.position.y = 1.9;
  const bulb = new THREE.Mesh(new THREE.OctahedronGeometry(0.17, 0), new THREE.MeshBasicMaterial({ color: 0xff5d8f }));
  bulb.position.y = 2.25;
  const feet = new THREE.Mesh(solid(new THREE.BoxGeometry(1.0, 0.18, 0.5), shade(color, -0.2), 0.05), vc);
  feet.position.y = 0.09;
  body.add(blob, belly, stalk, bulb, feet);
  group.add(body);
  // Nobody dies in French Toast; the "grave" is an empty stand.
  const grave = new THREE.Mesh(new THREE.SphereGeometry(0.01), new THREE.MeshBasicMaterial());
  grave.visible = false;
  group.add(grave);
  return { group, body, grave, alive: true };
}

/** Mini saucer that hovers over whoever is the Alien. */
export function makeMiniUfo() {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(solid(new THREE.SphereGeometry(0.7, 8, 4).scale(1, 0.3, 1), 0xc9cfe0, 0.1), vc));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.32, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x9be7ff }));
  dome.position.y = 0.1;
  g.add(dome);
  return g;
}
