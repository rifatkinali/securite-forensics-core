// Independent 0.9.22 track and auxiliary decoders. No grouping or clock alignment.
function coord(s, h, lat) {
  if (
    !(lat ? /^\d{4}(\.\d+)?$/ : /^\d{5}(\.\d+)?$/).test(s) ||
    !(lat ? ["N", "S"] : ["E", "W"]).includes(h)
  )
    return NaN;
  let m = +s % 100,
    v = Math.floor(+s / 100) + m / 60;
  return m >= 60 || v > (lat ? 90 : 180)
    ? NaN
    : v * ("SW".includes(h) ? -1 : 1);
}
function parse(line, i) {
  let match = line.match(/^\$([A-Z]{2}RMC,[^*]+)\*([0-9a-fA-F]{2})$/);
  if (
    !match ||
    [...match[1]].reduce((a, c) => a ^ c.charCodeAt(0), 0) !==
      parseInt(match[2], 16)
  )
    return;
  let [, t, status, a, b, c, d, sog, , date, , , mode] = match[1].split(",");
  if (
    status !== "A" ||
    ["N", "E", "M", "S"].includes(mode) ||
    !/^([01]\d|2[0-3])[0-5]\d[0-5]\d(\.\d{1,3})?$/.test(t) ||
    !/^\d{6}$/.test(date)
  )
    return;
  let lat = coord(a, b, true),
    lon = coord(c, d, false),
    y = +date.slice(4),
    month = +date.slice(2, 4),
    day = +date.slice(0, 2);
  let ms = Date.UTC(
    y + (y < 80 ? 2000 : 1900),
    month - 1,
    day,
    +t.slice(0, 2),
    +t.slice(2, 4),
    +t.slice(4, 6),
    +t.slice(7).padEnd(3, "0"),
  );
  if (
    !Number.isFinite(lat + lon) ||
    new Date(ms).getUTCDate() !== day ||
    month < 1 ||
    month > 12
  )
    return;
  return {
    line: i + 1,
    ms,
    lat,
    lon,
    sog: /^\d+(\.\d+)?$/.test(sog) && Number.isFinite(+sog) ? +sog : null,
    raw: line,
  };
}
function ais(fields) {
  const [id, total, part, , , body, pad] = fields;
  if (
    fields.length !== 7 ||
    total !== "1" ||
    part !== "1" ||
    pad !== "0" ||
    !/^[0-W`-w]{28}$/.test(body)
  )
    return;
  const bits = Array.from(body, (c) => {
    const v = c.charCodeAt(0) - 48;
    return (v > 39 ? v - 8 : v).toString(2).padStart(6, "0");
  }).join("");
  const n = (offset, size) => parseInt(bits.slice(offset, offset + size), 2);
  const signed = (o, w) => n(o, w) - (bits[o] === "1" ? 2 ** w : 0);
  const type = n(0, 6),
    mmsi = n(8, 30);
  if (type < 1 || type > 3 || !mmsi || mmsi > 999999999) return;
  const lon = signed(61, 28) / 600000,
    lat = signed(89, 27) / 600000;
  const available = Math.abs(lon) <= 180 && Math.abs(lat) <= 90;
  const sog = n(50, 10),
    cog = n(116, 12),
    heading = n(128, 9),
    sec = n(137, 6);
  return {
    kind: id.slice(-3),
    type,
    mmsi: String(mmsi).padStart(9, "0"),
    lon: available ? lon : null,
    lat: available ? lat : null,
    sog: sog === 1023 ? null : sog / 10,
    speedLowerBound: sog === 1022,
    cog: cog < 3600 ? cog / 10 : null,
    heading: heading < 360 ? heading : null,
    sec: sec < 60 ? sec : null,
  };
}
function auxiliary(line) {
  const m = line.match(/^([!$])([^*]+)\*([0-9A-Fa-f]{2})$/);
  if (
    !m ||
    [...m[2]].reduce((a, c) => a ^ c.charCodeAt(0), 0) !== parseInt(m[3], 16)
  )
    return;
  const a = m[2].split(","),
    kind = a[0].slice(-3);
  if (m[1] === "!") return /^AIVD[MO]$/.test(a[0]) ? ais(a) : undefined;
  if (!/^[A-Z]{5}$/.test(a[0])) return;
  const num = (v) => (/^[+-]?\d+(\.\d+)?$/.test(v) && isFinite(+v) ? +v : NaN);
  const v = num(a[1]);
  if (kind === "HDT" && a[2] === "T" && v >= 0 && v < 360)
    return { kind, value: v };
  if (kind === "ROT" && a[2] === "A" && Number.isFinite(v))
    return { kind, value: v };
  if (kind === "RSA" && a[2] === "A" && Math.abs(v) <= 180)
    return { kind, value: v };
  if (kind === "VHW" && a[6] === "N" && num(a[5]) >= 0)
    return { kind, value: num(a[5]) };
  if (
    kind === "GGA" &&
    /^([01]\d|2[0-3])[0-5]\d[0-5]\d(\.\d+)?$/.test(a[1]) &&
    /^[1-8]$/.test(a[6])
  ) {
    const lat = coord(a[2], a[3], true),
      lon = coord(a[4], a[5], false);
    if (Number.isFinite(lat + lon))
      return { kind, lat, lon, utc: a[1], quality: +a[6] };
  }
}
// A syntactically valid envelope is transparent to the RMC track unless
// the sentence IS an RMC that failed its domain checks.
function envelope(raw) {
  const m = raw.match(/^[!$]([A-Z0-9]{3,10},[ -~]*)\*([0-9a-fA-F]{2})$/);
  if (!m || m[1].includes("*")) return false;
  let check = 0;
  for (let i = 0; i < m[1].length; i++) check ^= m[1].charCodeAt(i);
  return check === parseInt(m[2], 16);
}

export {parse as parseRmc, auxiliary, envelope};
