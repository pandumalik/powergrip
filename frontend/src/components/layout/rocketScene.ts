import {
  AmbientLight,
  CubicBezierCurve,
  CylinderGeometry,
  DirectionalLight,
  ExtrudeGeometry,
  Group,
  LatheGeometry,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  Shape,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  WebGLRenderer,
  type BufferGeometry,
  type Material,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/** Toy colors of the sign-in rocket. Fixed, not theme tokens: it looks the same in both themes. */
const COLORS = {
  red: '#de4136',
  blue: '#4261c4',
  yellow: '#e2991d',
  metal: '#d3d2d0',
  rim: '#9b9c99',
} as const;

/** Same drawing area as the still picture, so both versions line up. Units are its pixels, centered. */
const WIDTH = 320;
const HEIGHT = 300;

interface Frame {
  seconds: number;
  /** Where the pointer is, from -1 to 1 on each axis; 0 when it has not moved. */
  look: Vector2;
  /** Progress of the one-off animation from 0 to 1; 0 when it is not playing. */
  action: number;
  /** How far below its place it still is while it flies in; 0 once it has arrived. */
  drop: number;
}

/** Soft plastic, like modelling clay. */
const clay = (color: number | string, extra = {}) =>
  new MeshStandardMaterial({ color, roughness: 0.42, ...extra });

const add = (parent: Object3D, geometry: BufferGeometry, material: Material, x = 0, y = 0, z = 0) => {
  const mesh = new Mesh(geometry, material);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
};

const ball = () => new SphereGeometry(1, 32, 24);

/** Balls as [x, y, radius] measured from the top left corner. */
function cloud(scene: Scene, balls: [number, number, number][], z: number) {
  const group = new Group();
  // The glow softens the seams between the balls.
  const material = clay(0xffffff, { roughness: 1, emissive: 0xffffff, emissiveIntensity: 0.25 });
  for (const [x, y, r] of balls) add(group, ball(), material, x - WIDTH / 2, HEIGHT / 2 - y, z).scale.setScalar(r);
  scene.add(group);
  return group;
}

const smallClouds = (scene: Scene) => {
  const left = cloud(scene, [[48, 71, 12], [62, 60, 15], [80, 62, 14], [92, 73, 11], [70, 74, 13]], -40);
  const right = cloud(scene, [[245, 247, 12], [257, 236, 13], [273, 239, 13], [284, 248, 10], [265, 249, 12]], -20);
  return (seconds: number) => {
    left.position.x = Math.sin(seconds * 0.35) * 8;
    right.position.x = Math.sin(seconds * 0.3 + 2) * 8;
  };
};

const curve = (...points: [number, number][]) => {
  const [a, b, c, d] = points.map(([x, y]) => new Vector2(x, y));
  return new CubicBezierCurve(a, b, c, d).getPoints(24);
};
/** Spins a side view around the upright axis. Points run upward, so the surface faces outward. */
const turned = (points: Vector2[]) => new LatheGeometry(points, 56);

/** Builds the rocket and its clouds. Returns what moves them each frame. */
function buildRocket(scene: Scene) {
  const matte = { roughness: 0.6 };
  const red = clay(COLORS.red, matte);

  // Built upright around its own axis, then tilted.
  const tilted = new Group();
  const rocket = new Group();
  tilted.add(rocket);
  scene.add(tilted);

  const nose = curve([28, 58], [22, 77], [13, 93], [0.01, 93]);
  const body = [
    ...curve([28.5, -64], [35, -48], [42, -28], [42, -6]),
    ...curve([42, -6], [42, 16], [36, 38], [28, 58]).slice(1),
  ];
  add(rocket, turned(nose), red);
  add(rocket, turned(body), clay(0xf3efec, matte));
  add(rocket, new TorusGeometry(28, 3.8, 20, 56), red, 0, -64).rotation.x = Math.PI / 2;
  const collar = [...curve([0.01, -87], [20, -87], [29.5, -88], [30.5, -82]), ...curve([30.5, -82], [31.5, -76], [31, -70], [28.5, -65])];
  add(rocket, turned(collar), clay(COLORS.metal, { metalness: 0.7, roughness: 0.38 }));

  const finShape = new Shape();
  finShape.moveTo(30, -22);
  finShape.bezierCurveTo(50, -26, 62, -44, 63, -66);
  finShape.bezierCurveTo(63.5, -76, 60, -84, 56, -92);
  finShape.bezierCurveTo(55, -94, 52, -94, 51.5, -91);
  finShape.bezierCurveTo(50, -76, 42, -64, 26, -58);
  const fin = new ExtrudeGeometry(finShape, {
    depth: 5,
    bevelSize: 3,
    bevelThickness: 3,
    bevelSegments: 8,
    curveSegments: 24,
  }).translate(3, 0, -2.5);
  // One fin at the back and one on each side, so none hides the flame.
  for (let i = 0; i < 3; i++) add(rocket, fin, red).rotation.y = Math.PI / 2 + (i * Math.PI * 2) / 3;

  // Leans back with the hull, which would poke through the glass otherwise.
  const porthole = new Group();
  porthole.position.set(0, 25, 38);
  porthole.rotation.x = -0.22;
  rocket.add(porthole);
  add(porthole, new TorusGeometry(20.5, 3.7, 24, 64), clay(COLORS.rim, matte));
  add(porthole, new CylinderGeometry(20, 20, 4, 64), clay(COLORS.blue, { roughness: 0.75 })).rotation.x = Math.PI / 2;

  const flameMaterial = clay(COLORS.yellow, { ...matte, emissive: COLORS.yellow, emissiveIntensity: 0.12 });
  const flameShape = [
    ...curve([0.01, -74], [2.5, -74], [3, -71], [5, -66]),
    ...curve([5, -66], [11.5, -50], [25.3, -28], [25.3, -14]),
    ...curve([25.3, -14], [25.3, -6], [22, -1], [18, 3]).slice(1),
  ];
  const flame = add(rocket, turned(flameShape), flameMaterial, 0, -86);

  const driftClouds = smallClouds(scene);
  const smoke = cloud(
    scene,
    [[42, 232, 22], [62, 212, 26], [100, 208, 29], [130, 232, 22], [108, 250, 28], [66, 252, 29], [88, 230, 30]],
    -60,
  );
  const puffs = Array.from({ length: 7 }, (_, i) => {
    const material = clay(0xffffff, { roughness: 1, emissive: 0xffffff, emissiveIntensity: 0.35, transparent: true });
    return { mesh: add(scene, ball(), material), material, start: i / 7, side: ((i * 3) % 7) - 3 };
  });

  return ({ seconds, look, action, drop }: Frame) => {
    // Crouch, then fly off along its own axis, faster and faster.
    const crouch = Math.sin(Math.min(1, action / 0.2) * Math.PI) * 14;
    const along = Math.max(0, (action - 0.18) / 0.36) ** 2 * 560 - crouch;
    const bob = Math.sin(seconds * 1.3) * 4;
    // Comes in nearly upright and leans over as it arrives.
    const tilt = 0.45 - look.x * 0.12 - (0.4 * drop) / (drop + 150);
    // The nose leans a little towards the viewer.
    tilted.rotation.set(0.28, 0, -tilt, 'ZXY');
    tilted.position.set(
      22 + bob * 0.6 + Math.sin(tilt) * along - (60 * drop) / (drop + 150),
      24 + bob + Math.cos(tilt) * along - drop,
      0,
    );
    rocket.rotation.y = Math.sin(seconds * 0.6) * 0.2 + look.x * 0.5 + action * Math.PI * 2;
    rocket.scale.set(1 + crouch / 200, 1 - crouch / 120, 1 + crouch / 200);
    flame.scale.set(1, 1 + Math.sin(seconds * 17) * 0.06 + Math.sin(seconds * 29) * 0.04 + (action > 0 ? 0.35 : Math.min(0.35, drop / 300)), 1);
    driftClouds(seconds);
    smoke.scale.setScalar(1 + Math.sin(seconds * 0.9) * 0.015);
    for (const { mesh, material, start, side } of puffs) {
      const age = (seconds * 0.22 + start) % 1;
      // Behind the smoke cloud, so they drift out from under it.
      mesh.position.set(-62 - age * 74 + side * age * 14, -72 - age * 56 - side * age * 12, -110);
      mesh.scale.setScalar(12 + age * 12);
      material.opacity = Math.min(1, age * 6) * (1 - age);
    }
  };
}

const ACTION_SECONDS = 1.7;
/** Flying in after sign-out: waits until the page is uncovered. */
const ARRIVAL_DELAY_SECONDS = 0.45;
const ARRIVAL_SECONDS = 1.5;

/** Draws the rocket into `container` and keeps it moving. With `arrives` it first flies in from below. Throws without WebGL. */
export function startRocket(container: HTMLElement, arrives: boolean): { stop: () => void; play: () => void } {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.toneMapping = NeutralToneMapping;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  // Reaches up to the top of the page and further right, so the rocket leaves the screen and not just a small box.
  const { clientWidth: width, clientHeight: height } = container;
  const place = container.getBoundingClientRect();
  const above = Math.max(0, Math.round(place.top + window.scrollY));
  // Ends at the lower edge of the brand band, so what flies in rises from behind the half below it.
  const band = container.closest('[data-login-band]')?.getBoundingClientRect();
  const below = arrives && band ? Math.max(0, Math.round(band.bottom - place.bottom)) : 0;
  const beside = 260;
  renderer.setSize(width + beside, above + height + below, false);
  renderer.domElement.style.cssText = `position:absolute;left:0;bottom:${-below}px;width:calc(100% + ${beside}px);max-width:none;height:calc(100% + ${above + below}px);pointer-events:none`;
  container.append(renderer.domElement);

  const scene = new Scene();
  const camera = new PerspectiveCamera(30, WIDTH / HEIGHT, 10, 2000);
  camera.position.z = HEIGHT / 2 / Math.tan((15 * Math.PI) / 180);
  camera.setViewOffset(width, height, 0, -above, width + beside, above + height + below);
  const generator = new PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const environment = generator.fromScene(room, 0.04);
  room.dispose();
  generator.dispose();
  scene.environment = environment.texture;
  scene.environmentIntensity = 0.55;
  scene.add(new AmbientLight(0xffffff, 0.5));
  const sun = new DirectionalLight(0xffffff, 1.7);
  sun.position.set(-160, 260, 320);
  scene.add(sun);

  const draw = buildRocket(scene);
  const target = new Vector2();
  const look = new Vector2();
  let playedAt = -Infinity;
  const onPointer = (e: PointerEvent) => {
    const box = container.getBoundingClientRect();
    const reach = (offset: number) => Math.max(-1, Math.min(1, offset / 500));
    target.set(reach(e.clientX - box.x - box.width / 2), reach(box.y + box.height / 2 - e.clientY));
  };

  // From just below that edge, in drawing units.
  const farBelow = ((height / 2 + below) * HEIGHT) / height + 130;
  let startedAt: number | undefined;

  const frame = (ms: number) => {
    startedAt ??= ms;
    const arrival = ((ms - startedAt) / 1000 - ARRIVAL_DELAY_SECONDS) / ARRIVAL_SECONDS;
    const drop = arrives ? farBelow * (1 - Math.max(0, Math.min(1, arrival))) ** 3 : 0;
    look.lerp(target, 0.08);
    const progress = (ms / 1000 - playedAt) / ACTION_SECONDS;
    draw({ seconds: ms / 1000, look, action: progress > 0 && progress < 1 ? progress : 0, drop });
    renderer.render(scene, camera);
  };

  window.addEventListener('pointermove', onPointer);
  renderer.setAnimationLoop(frame);

  return {
    play: () => {
      playedAt = performance.now() / 1000;
    },
    stop: () => {
      window.removeEventListener('pointermove', onPointer);
      renderer.setAnimationLoop(null);
      scene.traverse((object) => {
        if (!(object instanceof Mesh)) return;
        object.geometry.dispose();
        object.material.dispose();
      });
      environment.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
