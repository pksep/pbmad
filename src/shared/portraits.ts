export const PORTRAIT_KEYS: readonly string[] = [
  'jim',
  'livesey',
  'trelawney',
  'smollett',
  'silver',
  'ben-gunn',
  'flint',
  'bones',
];

export function isImageAvatar(value: string): boolean {
  return /\.(png|jpe?g|webp|gif)$/i.test(value);
}
