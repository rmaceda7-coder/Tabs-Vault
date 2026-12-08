/**
 * TensorFlow.js 3.x evaluates `!window` in its timer helper, which throws a
 * ReferenceError inside a Web Worker and leaves the WebGL backend waiting forever.
 * Declaring `window` as undefined makes that check work (it then uses setTimeout).
 * Must be imported before @tensorflow/tfjs.
 */
const g = self as unknown as { window?: unknown }
if (!('window' in g)) g.window = undefined

export {}
