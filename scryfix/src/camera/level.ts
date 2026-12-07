// "Is the phone flat?" — pure maths on what the browser's `deviceorientation` event reports, kept
// out of the component so it can be tested without a phone.
//
// `beta` is the front-back tilt and `gamma` the left-right tilt, both in degrees and both 0 when
// the phone lies flat, screen up — which is also how it is held over a card on a table.

// How far off flat still counts as flat. A card shot 3° off shows no visible keystone.
export const LEVEL_TOLERANCE_DEGREES = 3

// Past this the bubble just sits on the edge of its ring.
const BUBBLE_RANGE_DEGREES = 20

function radians(degrees: number): number {
  return (degrees * Math.PI) / 180
}

// The angle between the phone and the horizontal, whichever way it leans.
export function tiltDegrees(beta: number, gamma: number): number {
  const cosine = Math.cos(radians(beta)) * Math.cos(radians(gamma))
  return (Math.acos(Math.min(1, Math.max(-1, cosine))) * 180) / Math.PI
}

export function isLevel(beta: number, gamma: number): boolean {
  return tiltDegrees(beta, gamma) <= LEVEL_TOLERANCE_DEGREES
}

// Where to draw the bubble inside its ring: -1…1 on each axis, 0/0 when flat.
export function bubbleOffset(beta: number, gamma: number): { x: number; y: number } {
  const clamp = (degrees: number) => Math.min(1, Math.max(-1, degrees / BUBBLE_RANGE_DEGREES))
  return { x: clamp(gamma), y: clamp(beta) }
}

interface PermissionGatedOrientation {
  requestPermission?: () => Promise<'granted' | 'denied'>
}

// iOS only hands out orientation events after an explicit permission prompt, which itself must be
// asked from a tap — so this is called from the "Open the camera" button. Everywhere else there is
// nothing to ask. Resolves to false when the user said no or the browser has no such sensor API.
export async function requestOrientationAccess(): Promise<boolean> {
  if (typeof DeviceOrientationEvent === 'undefined') return false
  const gated = DeviceOrientationEvent as unknown as PermissionGatedOrientation
  if (typeof gated.requestPermission !== 'function') return true
  try {
    return (await gated.requestPermission()) === 'granted'
  } catch {
    return false
  }
}
