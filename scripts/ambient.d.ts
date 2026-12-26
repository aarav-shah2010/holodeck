// The few outside names used here, so the type check needs nothing installed.
declare const process: any; declare const Buffer: any; type Buffer = any;
declare namespace NodeJS { type ErrnoException = any }
declare const GPUBufferUsage: any; declare const GPUTextureUsage: any; declare const GPUShaderStage: any; declare const GPUMapMode: any;
declare module 'node:http' { export const createServer: (f: (req: any, res: any) => void) => any; export type IncomingMessage = any; export type ServerResponse = any }
declare module 'node:fs' { export const existsSync: any, mkdirSync: any, statSync: any, readFileSync: any, writeFileSync: any }
declare module 'node:fs/promises' { export const readFile: any, stat: any }
declare module 'node:module' { export const stripTypeScriptTypes: any }
declare module 'node:path' { export const extname: any, join: any, normalize: any, sep: string }
declare module 'node:url' { export const fileURLToPath: any }
declare module 'node:child_process' { export const spawn: any; export const execFile: (f: string, a: string[], cb: (e: any, out: string, err: string) => void) => any; export type ChildProcess = any }
