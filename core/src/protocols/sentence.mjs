// Preserve empty fields and the unnormalised body, including on checksum errors.
// Standard five-letter headers only. This does not decide measurement eligibility.
export function decodeSentence(sentence) {
  if (typeof sentence !== 'string') return null;
  const match = /^([!$])([A-Z]{5}),/.exec(sentence);
  if (!match) return null;
  const [, delimiter, header] = match;
  const star = sentence.indexOf('*');
  const body = sentence.slice(7, star < 0 ? sentence.length : star);
  const skip = error => ({delimiter, header, body, error, fields: null});
  if (sentence.length > 4096 || star !== sentence.length - 3 ||
      !/^[0-9a-fA-F]{2}$/.test(sentence.slice(-2)) || /[^ -~]/.test(body))
    return skip('Malformed envelope');
  let xor = 0;
  for (let i = 1; i < star; i++) xor ^= sentence.charCodeAt(i);
  if (xor !== parseInt(sentence.slice(-2), 16)) return skip('XOR mismatch');
  const f = [header, ...body.split(',')];

  return {delimiter, header, body, error: '', fields: f};
}
