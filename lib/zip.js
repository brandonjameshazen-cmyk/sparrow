// Just enough of the ZIP format to hand someone a folder. Files are stored, not compressed.
import { crc32 } from 'node:zlib';
export function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), d = Buffer.from(data), h = Buffer.alloc(26);
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(0x5a21, 8); // a fixed, valid date
    h.writeUInt32LE(crc32(d), 10); h.writeUInt32LE(d.length, 14); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(n.length, 22);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    parts.push(Buffer.from('PK\x03\x04'), h, n, d); dir.push(Buffer.from('PK\x01\x02'), Buffer.from([20, 0]), h, tail, n); at += 30 + n.length + d.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(18);
  e.writeUInt16LE(files.length, 4); e.writeUInt16LE(files.length, 6); e.writeUInt32LE(d.length, 8); e.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, d, Buffer.from('PK\x05\x06'), e]);
}
