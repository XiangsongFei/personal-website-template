// Synthetic still WebP. No user files are used in this fixture.
export const fixtureWebp=Buffer.from('UklGRsgCAABXRUJQVlA4WAoAAAAgAAAARwAALwAASUNDUMgBAAAAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADZWUDgg2gAAABAHAJ0BKkgAMAA+KRCGQiGhDEb+AAwBQllAM6tADVWekycABqauSHgcf6gdq/KrbHmqMKmwp93GwBlFol0PimyiAP78ZI/8pXuy0k6svnXcjGllJdlxfjAkHeDZZJUq9gMgqvjpnz5Lgim7+FvU51CrwEm4kVNKWQjlLFpb+ZD3A+fGw9ZqLnw/7l/vSf/8AIXlYPU5i07/O1L6D+hv9VX0H9DYmstBEroTCABzWOpG69rpkCo1vi+sdJKQymt2fduDI0gHP3ONWNqj0gk+BucV6Mtw0rXMAAAA','base64');

// A conventional static PDF with an exact byte count and a blank content stream.
// Every xref offset is computed from the resulting ASCII bytes.
export function sizedPdfParts(total){
  const entries=[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>',
  ];
  const offsets=[];
  let prefix='%PDF-1.4\n';
  for(const [i,entry] of entries.entries()){
    offsets.push(prefix.length);
    prefix+=(i+1)+' 0 obj\n'+entry+'\nendobj\n';
  }
  offsets.push(prefix.length);
  prefix+='4 0 obj\n<< /Length ';
  const middle=' >>\nstream\n';
  function suffix(xref){
    return '\nendstream\nendobj\nxref\n0 5\n0000000000 65535 f \n'+
      offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
      'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n'+String(xref).padStart(8,'0')+'\n%%EOF\n';
  }
  const contentLength=total-prefix.length-8-middle.length-suffix(0).length;
  if(contentLength<0)throw Error('PDF fixture too small');
  const before=prefix+String(contentLength).padStart(8,'0')+middle;
  const after=suffix(before.length+contentLength+'\nendstream\nendobj\n'.length);
  return {before,contentLength,after};
}
