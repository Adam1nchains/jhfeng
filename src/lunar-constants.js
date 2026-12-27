// Lengths in metres. Steering uses its own effective wheelbase.
export const GRAVITY = 1.62;
export const ROVER_RADIUS = 1.25;
export const RIDE_HEIGHT = 1.06;
export const WHEEL_RADIUS = .44;
export const WHEEL_WIDTH = .32;
export const TREAD_WIDTH = .36;
export const GROUSERS = 16;
export const WHEELBASE = 2.4;
export const TRACK_WIDTH = 2.06;

// Left then right, front to rear on each side. Positive local Z points aft.
export const WHEELS = [-TRACK_WIDTH / 2, TRACK_WIDTH / 2].flatMap(x =>
  [-WHEELBASE / 2, 0, WHEELBASE / 2].map(z => ({ x, z })));
export const FRONT = [0, 3];
export const REAR = [2, 5];
export function trailingAxle(direction) { return direction < 0 ? FRONT : REAR; }
