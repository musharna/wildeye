import * as Cesium from 'cesium';
import { circleOutline } from './whatLivesHere.js';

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
 * Where a searched circle's centre should go (window px) and how far the camera rises (`zoom`, the height's factor, 1 or more), or null when
 * the card leaves the circle be or there is no room above it. `radius` is the circle's radius on screen now (px); `globe` {left, right}
 * is the globe canvas's span across the window (px), which the circle must fit.
 * The card is in the way when it covers the spot (as spotShift) or its top edge cuts the circle within half the radius below the spot,
 * which hides a fifth of the disc or more. Then the circle goes midway into the room between the chrome above (`top`) and the card, and
 * when it is wider than that room the camera rises until it fits (never lower): on a 390x844 phone the 10 km circle at 40 km up was 360 px
 * across and the room above the list 114 px, so the spot showed and half its circle did not (critic 4, 2026-12-08).
 */
export function circleShift({ spot, radius, card, top, globe, margin = 24, pad = 8, minRoom = 48 }) {
  if (!spot || !card || !(radius > 0)) return null;
  const across = spot.x >= card.left - margin && spot.x <= card.right + margin;
  const covered = across && spot.y <= card.bottom + margin && spot.y >= Math.min(card.top - margin, card.top - radius / 2);
  if (!covered) return null;
  const roomTop = top + pad;
  const roomBottom = card.top - pad;
  if (roomBottom - roomTop < minRoom) return null;
  const fit = Math.min((roomBottom - roomTop) / 2, (globe.right - globe.left) / 2 - pad);
  const zoom = Math.max(1, radius / fit);
  const r = radius / zoom;
  return { x: Math.round(Math.min(Math.max(spot.x, globe.left + pad + r), globe.right - pad - r)), y: Math.round((roomTop + roomBottom) / 2), zoom };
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
 * ({ lat, lon, radiusKm? }) → void. Reads the card's box and the chrome above once the card has come to rest (whenAtRest), then pans
 * when the card covers the spot. `topOf(spot)` is the lowest edge of the chrome above the spot's column (a side panel beside the card
 * does not count). With `radiusKm` (a What lives here search) the circle is kept in view as well, the camera rising when it must
 * (circleShift); without it (a read spot's cross) only the spot is (spotShift).
 */
export function createRevealSpot({ viewer, cardElement, topOf, nextFrame = (fn) => requestAnimationFrame(fn), duration = 0.6 }) {
  return ({ lat, lon, radiusKm = null }) => {
    whenAtRest({ read: () => (cardElement.hidden ? null : cardElement.getBoundingClientRect()), nextFrame }, (cardBox) => {
      if (!cardBox || cardElement.hidden) return;
      const scene = viewer.scene;
      const canvasBox = scene.canvas.getBoundingClientRect();
      const toWindow = (p) => {
        const at = Cesium.SceneTransforms.worldToWindowCoordinates(scene, Cesium.Cartesian3.fromDegrees(p.lon, p.lat));
        return at ? { x: canvasBox.left + at.x, y: canvasBox.top + at.y } : null;
      };
      const spot = toWindow({ lat, lon });
      if (!spot) return; // the spot is on the far side of the globe
      // the circle's radius on screen: the farthest of its north, east, south and west points (all on this side of the globe)
      const rim = radiusKm > 0 ? circleOutline({ lat, lon, radiusKm, vertices: 4 }).map(toWindow) : [];
      const radius = rim.length && rim.every(Boolean) ? Math.max(...rim.map((p) => Math.hypot(p.x - spot.x, p.y - spot.y))) : null;
      const target = radius
        ? circleShift({ spot, radius, card: cardBox, top: topOf(spot), globe: canvasBox })
        : spotShift({ spot, card: cardBox, top: topOf(spot) });
      if (!target) return;
      const c = viewer.camera.positionCartographic;
      const height = c.height * (target.zoom ?? 1);
      const orientation = { heading: viewer.camera.heading, pitch: viewer.camera.pitch, roll: viewer.camera.roll };
      // the ground under the target as the camera would see it at its new height, before the pan (the camera itself when it keeps its height)
      let probe = viewer.camera;
      if (height !== c.height) {
        probe = new Cesium.Camera(scene);
        probe.frustum = viewer.camera.frustum.clone();
        probe.setView({ destination: Cesium.Cartesian3.fromRadians(c.longitude, c.latitude, height), orientation });
      }
      const ground = probe.pickEllipsoid(new Cesium.Cartesian2(target.x - canvasBox.left, target.y - canvasBox.top), scene.globe.ellipsoid);
      if (!ground) return;
      const g = Cesium.Cartographic.fromCartesian(ground);
      const next = panBy({
        camera: { lon: Cesium.Math.toDegrees(c.longitude), lat: Cesium.Math.toDegrees(c.latitude) },
        spot: { lon, lat },
        groundAtTarget: { lon: Cesium.Math.toDegrees(g.longitude), lat: Cesium.Math.toDegrees(g.latitude) },
      });
      viewer.camera.flyTo({ destination: Cesium.Cartesian3.fromDegrees(next.lon, next.lat, height), orientation, duration });
    });
  };
}
