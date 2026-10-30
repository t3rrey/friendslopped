// Vercel function entry. The real server is bundled from apps/server/src/vercel.ts at install time
// (see installCommand in vercel.json) because the workspace packages ship TypeScript source.
export { default } from '../apps/server/dist/ws.mjs';
