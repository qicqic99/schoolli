export function normalize(value) {
  return value.normalize('NFKC').replace(/\s/g, '').replace(/-/g, '之').replaceAll('台', '臺').replaceAll('路ㄧ段', '路一段').replace(/\[(\p{Script=Han})\]/gu, '$1');
}
