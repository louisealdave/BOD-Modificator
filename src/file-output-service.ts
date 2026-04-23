import * as fs from "fs";
import * as path from "path";
import type { OutputMetadata, SaveResult, CopyResult, ParsedBOD } from "./types";
import { serialize } from "./xml-service";

/**
 * Construct the output filename from metadata.
 * Format: `{country}-{erp}-{scenario}-{accountingEntity}.xml`
 */
export function buildFilename(metadata: OutputMetadata): string {
  return `${metadata.country}-${metadata.erp}-${metadata.scenario}-${metadata.accountingEntity}.xml`;
}

/**
 * Check whether a file already exists at the given path.
 */
export function fileExists(filePath: string): boolean {
  return fs.existsSync(filePath);
}

/**
 * Serialize a ParsedBOD to XML and save it to the output directory.
 * Returns a SaveResult indicating success, the full file path, and
 * whether an existing file was overwritten.
 */
export function save(
  bod: ParsedBOD,
  outputDir: string,
  metadata: OutputMetadata
): SaveResult {
  const filename = buildFilename(metadata);
  const filePath = path.join(outputDir, filename);
  const overwritten = fileExists(filePath);

  try {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const xml = serialize(bod);
    fs.writeFileSync(filePath, xml, "utf-8");

    return { success: true, filePath, overwritten };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, filePath, overwritten, error: message };
  }
}

/**
 * Copy a file from source to destination.
 * Returns a CopyResult indicating success or failure with error details.
 */
export function copyToDestination(
  sourcePath: string,
  destinationPath: string
): CopyResult {
  try {
    const destDir = path.dirname(destinationPath);
    if (!fs.existsSync(destDir)) {
      fs.mkdirSync(destDir, { recursive: true });
    }

    fs.copyFileSync(sourcePath, destinationPath);

    return { success: true, destinationPath };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, destinationPath, error: message };
  }
}

/**
 * Create a zip file containing multiple files.
 * Returns the path to the created zip file.
 */
export function zipFiles(filePaths: string[], zipPath: string): { success: boolean; zipPath: string; error?: string } {
  try {
    const archiver = require("archiver");
    const output = fs.createWriteStream(zipPath);
    const archive = archiver("zip", { zlib: { level: 9 } });

    return new Promise((resolve) => {
      output.on("close", () => {
        resolve({ success: true, zipPath });
      });

      archive.on("error", (err: Error) => {
        resolve({ success: false, zipPath, error: err.message });
      });

      archive.pipe(output);

      for (const fp of filePaths) {
        archive.file(fp, { name: path.basename(fp) });
      }

      archive.finalize();
    }) as any;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return { success: false, zipPath, error: message };
  }
}
