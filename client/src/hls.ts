// What the film player and the music bar share when a play is not direct.
export const loadHls = () => import('hls.js/light').then(m => m.default)
// A revoked share must stop soon, so never buffer far ahead or keep much behind.
export const hlsConfig = (startPosition: number) => ({ maxBufferLength: 30, maxMaxBufferLength: 30, backBufferLength: 30, enableWorker: false, startPosition })
