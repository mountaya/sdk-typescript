import { describe, expect, it } from "vite-plus/test";

import { snapCameraKey } from "./snapCameraKey.js";

interface FakeCamera {
  bearing: number;
  height: number;
  offsetX: number;
  pitch: number;
  scale: number;
  width: number;
  zoom: number;
}

const steadyCamera: FakeCamera = {
  bearing: 0,
  height: 600,
  offsetX: 0,
  pitch: 0,
  scale: 1000,
  width: 800,
  zoom: 12,
};

// A projection of a few lines of arithmetic: `offsetX` stands for a padding that moves every
// pixel, `scale` for a field of view that changes their spacing. Neither is a channel the key
// names, so only the probes can see them.
const fakeMap = (camera: FakeCamera): Parameters<typeof snapCameraKey>[0] => {
  const center = { lat: 45, lng: 6 };
  const canvas = { height: camera.height, width: camera.width };

  return {
    getBearing: () => camera.bearing,
    getCanvas: () => canvas,
    getCenter: () => center,
    getPitch: () => camera.pitch,
    getZoom: () => camera.zoom,
    project: ({ lat, lng }: { lat: number; lng: number }) => ({
      x: camera.offsetX + (lng - center.lng) * camera.scale,
      y: (center.lat - lat) * camera.scale,
    }),
  };
};

describe("snapCameraKey", () => {
  it("answers the same key for a steady camera", () => {
    expect(snapCameraKey(fakeMap(steadyCamera))).toBe(snapCameraKey(fakeMap({ ...steadyCamera })));
  });

  it("changes with each named channel", () => {
    const steady = snapCameraKey(fakeMap(steadyCamera));

    expect(snapCameraKey(fakeMap({ ...steadyCamera, zoom: 13 }))).not.toBe(steady);
    expect(snapCameraKey(fakeMap({ ...steadyCamera, bearing: 30 }))).not.toBe(steady);
    expect(snapCameraKey(fakeMap({ ...steadyCamera, pitch: 40 }))).not.toBe(steady);
    expect(snapCameraKey(fakeMap({ ...steadyCamera, width: 801 }))).not.toBe(steady);
  });

  it("changes with a projection change no named channel carries", () => {
    const steady = snapCameraKey(fakeMap(steadyCamera));

    // A padding moves both probes; a field of view changes the spacing between them.
    expect(snapCameraKey(fakeMap({ ...steadyCamera, offsetX: 12 }))).not.toBe(steady);
    expect(snapCameraKey(fakeMap({ ...steadyCamera, scale: 1100 }))).not.toBe(steady);
  });
});
