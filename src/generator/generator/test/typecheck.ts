import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';

const CACHE_DIR = resolve(__dirname, '../../../../node_modules/.cache');

/**
 * Type-checks the given files together and returns the diagnostics per file.
 * Files may import each other by relative path (without extension) and may
 * import any package installed in this repository.
 */
export const typecheck = (files: Record<string, string>) => {
  mkdirSync(CACHE_DIR, { recursive: true });
  const directory = mkdtempSync(join(CACHE_DIR, 'kysely-codegen-typecheck-'));

  try {
    const paths = Object.entries(files).map(([name, source]) => {
      const path = join(directory, name);
      writeFileSync(path, source);
      return path;
    });

    const program = ts.createProgram(paths, {
      lib: ['lib.es2022.d.ts'],
      module: ts.ModuleKind.CommonJS,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      noEmit: true,
      skipLibCheck: true,
      strict: true,
      target: ts.ScriptTarget.ES2022,
      types: ['node'],
    });

    return Object.fromEntries(
      Object.keys(files).map((name) => {
        const sourceFile = program.getSourceFile(join(directory, name))!;
        const diagnostics = ts.getPreEmitDiagnostics(program, sourceFile);

        return [
          name,
          diagnostics.map((diagnostic) => {
            const message = ts.flattenDiagnosticMessageText(
              diagnostic.messageText,
              '\n',
            );
            const line =
              diagnostic.file && diagnostic.start !== undefined
                ? diagnostic.file.getLineAndCharacterOfPosition(
                    diagnostic.start,
                  ).line + 1
                : 0;

            return `${line}: TS${diagnostic.code} ${message}`;
          }),
        ];
      }),
    ) as Record<string, string[]>;
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
};
