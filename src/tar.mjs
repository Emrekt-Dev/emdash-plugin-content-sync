/** Just enough uncompressed tar to write and read `.emdash` site packages. */
const BLOCK = 512;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function header(name, size) {
	const block = new Uint8Array(BLOCK);
	const put = (text, offset) => block.set(encoder.encode(text), offset);
	const octal = (value, width) => `${value.toString(8).padStart(width - 1, "0")}\0`;
	if (encoder.encode(name).length > 100) throw new Error(`File name too long: ${name}`);
	put(name, 0);
	put(octal(0o644, 8), 100);
	put(octal(0, 8), 108);
	put(octal(0, 8), 116);
	put(octal(size, 12), 124);
	put(octal(Math.floor(Date.now() / 1000), 12), 136);
	put("        ", 148);
	put("0", 156);
	put("ustar\x0000", 257);
	put(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0")}\0 `, 148);
	return block;
}

/** @param {Array<[string, Uint8Array]>} files in package order, manifest first */
export function writeTar(files) {
	const parts = [];
	for (const [name, bytes] of files) {
		parts.push(header(name, bytes.length), bytes);
		parts.push(new Uint8Array((BLOCK - (bytes.length % BLOCK)) % BLOCK));
	}
	parts.push(new Uint8Array(BLOCK * 2));
	return new Blob(parts, { type: "application/x-tar" });
}

/** @returns {Promise<Map<string, Uint8Array>>} */
export async function readTar(blob) {
	const all = new Uint8Array(await blob.arrayBuffer());
	const text = (from, length) => decoder.decode(all.subarray(from, from + length)).split("\0")[0];
	const files = new Map();
	for (let at = 0; at + BLOCK <= all.length && all[at] !== 0; ) {
		const name = text(at, 100);
		const size = parseInt(text(at + 124, 12).trim(), 8);
		if (!Number.isFinite(size) || at + BLOCK + size > all.length) {
			throw new Error("The backup file is damaged or cut short.");
		}
		files.set(name, all.subarray(at + BLOCK, at + BLOCK + size));
		at += BLOCK + Math.ceil(size / BLOCK) * BLOCK;
	}
	return files;
}
