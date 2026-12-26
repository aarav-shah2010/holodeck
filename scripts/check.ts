/** Type check without installing anything: uses a TypeScript that is already on this machine. */
import { createRequire } from 'node:module';
import { readdirSync } from 'node:fs';
const root = new URL('..', import.meta.url).pathname.replace(/%20/g, ' '), req = createRequire(import.meta.url);
const places = [process.env.TYPESCRIPT, 'typescript', '/Applications/Visual Studio Code.app/Contents/Resources/app/extensions/node_modules/typescript/lib/typescript.js', '/Applications/Cursor.app/Contents/Resources/app/extensions/node_modules/typescript/lib/typescript.js'].filter(Boolean) as string[];
let ts: any; for (const p of places) try { ts = req(p); break; } catch {}
if (!ts) { console.error('No TypeScript found. Install it, or set TYPESCRIPT to the path of typescript.js.'); process.exit(2); }
const files = readdirSync(root + 'src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => root + 'src/' + f);
const program = ts.createProgram([...files, root + 'scripts/ambient.d.ts'], { noEmit: true, strict: true, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, lib: ['lib.esnext.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], skipLibCheck: true, types: [] });
const found = ts.getPreEmitDiagnostics(program);
for (const d of found.slice(0, 60)) { const at = d.file ? `${d.file.fileName.slice(root.length)}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}` : ''; console.log(`${at}  ${ts.flattenDiagnosticMessageText(d.messageText, ' ').slice(0, 220)}`); }
console.log(`TypeScript ${ts.version}: ${files.length} files, ${found.length} problems`); process.exit(found.length ? 1 : 0);
