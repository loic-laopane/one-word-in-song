/**
 * Code de partie à saisir à la main quand la découverte automatique ne trouve rien.
 * Sur un réseau domestique (masque /24), l'hôte est désigné par le dernier nombre de son adresse
 * et par le port utilisé : code = dernier octet × 10 + (port − BASE_PORT). Ex. 192.168.1.42:47820 → « 420 ».
 */
export const BASE_PORT = 47820;

export function encodeCode(ip: string | null | undefined, port: number): string | null {
  const m = ip?.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  const slot = port - BASE_PORT;
  if (!m || slot < 0 || slot > 9) return null;
  return String(Number(m[4]) * 10 + slot);
}

export function decodeCode(code: string, myIp: string | null | undefined): { host: string; port: number } | null {
  const m = myIp?.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  const digits = code.replace(/\D/g, '');
  if (!m || !digits) return null;
  const n = Number(digits);
  const octet = Math.floor(n / 10);
  if (octet < 1 || octet > 254) return null;
  return { host: `${m[1]}.${m[2]}.${m[3]}.${octet}`, port: BASE_PORT + (n % 10) };
}
