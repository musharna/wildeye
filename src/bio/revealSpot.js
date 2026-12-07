import * as Cesium from 'cesium';

/**
 * Keeps a read or searched spot in view beside the card that describes it. On a phone the card is a wide box low on the
 * screen, and a tap in the lower half put the card over the spot it was about (critic 2026-12-05). When the card covers the
 * spot, the camera pans so the spot sits midway in the room above the card; otherwise nothing moves.
 */

/**
 * Where the spot should go (window px), or null when the card does not cover it or there is no room above the card.
 * `spot` {x, y}; `card` a rect {left, right, top, bottom}; `top` the lowest edge of the chrome above the globe.
 */
export function spotShift({ spot, card, top, margin = 24, minRoom = 48 }) {
  if (!spot || !card) return null;
  const covered = spot.x >= card.left - margin && spot.x <= card.right + margin && spot.y >= card.top - margin && spot.y <= card.bottom + margin;
  if (!covered) return null;
  const roomTop = top + margin;
  const roomBottom = card.top - margin;
  if (roomBottom - roomTop < minRoom) return null;
  return { x: spot.x, y: Math.round((roomTop + roomBottom) / 2) };
}

/**
 * The camera position after which the spot sits where `groundAtTarget` (the ground now under the target point) is: the
 * camera moves by spot − groundAtTarget, height and orientation kept. Degrees; longitude wrapped into [-180, 180).
 */
export function panBy({ camera, spot, groundAtTarget }) {
  const lon = camera.lon + (spot.lon - groundAtTarget.lon);
  return { lon: ((((lon + 180) % 360) + 360) % 360) - 180, lat: Math.max(-89.9, Math.min(89.9, camera.lat + (spot.lat - groundAtTarget.lat))) };
}

/**
 * Calls `fn(box)` once `read()` has returned the same box for `frames` frames in a row, or at the `maxFrames`th read (a box
 * that keeps moving is taken as it stands then). A card just shown is placed over its first frames: on a 390×844 phone the
 * bottom stack moved it from 635 to 511 to 494 px, and a reveal that read the entry box found the spot clear of it while the
 * card then rose over it (live 2026-12-07, 2 of 4 runs).
 */
export function whenAtRest({ read, nextFrame, frames = 3, maxFrames = 30 }, fn) {
  const key = (b) => (b ? `${b.left},${b.top},${b.right},${b.bottom}` : '');
  let last = null;
  let same = 0;
  let n = 0;
  const tick = () => {
    const box = read();
    const k = key(box);
    same = k === last ? same + 1 : 1;
    last = k;
    n += 1;
    if (same >= frames || n >= maxFrames) fn(box);
    else nextFrame(tick);
  };
  nextFrame(tick);
}

/**
 * ({ lat, lon }) → void. Reads the card's box and the chrome above once the card has come to rest (whenAtRest), then pans
 * when the card covers the spot. `topOf(spot)` is the lowest edge of the chrome
 * above the spot's column (a side panel beside the card does not count).
 */
export function createRevealSpot({ viewer, cardElement, topOf, nextFrame = (fn) => requestAnimationFrame(fn), duration = 0.6 }) {
  return ({ lat, lon }) => {
    whenAtRest({ read: () => (cardElement.hidden ? null : cardElement.getBoundingClientRect()), nextFrame }, (cardBox) => {
      if (!cardBox || cardElement.hidden) return;
      const scene = viewer.scene;
      const canvasBox = scene.canvas.getBoundingClientRect();
      const at = Cesium.SceneTransforms.worldToWindowCoordinates(scene, Cesium.Cartesian3.fromDegrees(lon, lat));
      if (!at) return; // the spot is on the far side of the globe
      const spot = { x: canvasBox.left + at.x, y: canvasBox.top + at.y };
      const target = spotShift({ spot, card: cardBox, top: topOf(spot) });
      if (!target) return;
      const ground = viewer.camera.pickEllipsoid(new Cesium.Cartesian2(target.x - canvasBox.left, target.y - canvasBox.top), scene.globe.ellipsoid);
      if (!ground) return;
      const g = Cesium.Cartographic.fromCartesian(ground);
      const c = viewer.camera.positionCartographic;
      const next = panBy({
        camera: { lon: Cesium.Math.toDegrees(c.longitude), lat: Cesium.Math.toDegrees(c.latitude) },
        spot: { lon, lat },
        groundAtTarget: { lon: Cesium.Math.toDegrees(g.longitude), lat: Cesium.Math.toDegrees(g.latitude) },
      });
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(next.lon, next.lat, c.height),
        orientation: { heading: viewer.camera.heading, pitch: viewer.camera.pitch, roll: viewer.camera.roll },
        duration,
      });
    });
  };
}
