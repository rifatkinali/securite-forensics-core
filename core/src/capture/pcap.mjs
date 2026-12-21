// Passive framing only. Classic PCAP 2.4, Ethernet, 0–2 802.1Q/802.1ad
// headers, IPv4 without fragmentation and exactly one UDP datagram.
// No reassembly, port filtering, protocol decoding or checksum verification.
// clock is PCAP time, with no adjustment to sensor time. Offsets are relative
// to the first byte of b. A skipped packet has an empty range at end.
// A malformed container throws. Discard any partial results in that case.
export function channelPcap(b, emit) {
  if (b.byteLength < 4) return false;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const magic = v.getUint32(0);
  if (magic === 0x0a0d0d0a) throw Error("PCAPNG unsupported. Export classic PCAP.");
  const little = magic === 0xd4c3b2a1 || magic === 0x4d3cb2a1;
  if (!little && magic !== 0xa1b2c3d4 && magic !== 0xa1b23c4d) return false;
  const nano = magic === 0x4d3cb2a1 || magic === 0xa1b23c4d;
  const be = (i) => v.getUint16(i);
  const u32 = (i) => v.getUint32(i, little);
  const ip = (i) => b[i] + "." + b[i + 1] + "." + b[i + 2] + "." + b[i + 3];
  if (b.length < 24) throw Error("Incomplete PCAP header.");
  if (v.getUint16(4, little) !== 2 || v.getUint16(6, little) !== 4)
    throw Error("Requires classic PCAP 2.4.");
  const snaplen = u32(16), network = u32(20);
  if (!snaplen) throw Error("Invalid PCAP snapshot length.");
  // If explicitly present, the FCS length field counts 16-bit words.
  const fcs = network & 0x04000000 ? (network >>> 28) * 2 : 0;
  function frame(row, pos, end) {
    if ((network & 65535) !== 1) return "Non-Ethernet";
    if (pos + 14 > end) return "Truncated Ethernet";
    let h = pos + 14, type = be(h - 2), vlan = "";
    for (let n = 0; type === 0x8100 || type === 0x88a8; n++) {
      if (n === 2) return "Too many VLAN tags";
      if (h + 4 > end) return "Truncated VLAN";
      vlan += (n ? "/" : "VLAN ") + (be(h) & 4095);
      type = be(h + 2);
      h += 4;
    }
    if (type !== 0x0800) return "Non-IPv4";
    if (h + 20 > end) return "Truncated IPv4";
    const ihl = (b[h] & 15) * 4, length = be(h + 2);
    if ((b[h] >>> 4) !== 4 || ihl < 20 || length < ihl)
      return "Invalid IPv4 header";
    const limit = h + length;
    if (limit > end) return "Truncated IPv4";
    if (be(h + 6) & 0x3fff) return "Fragmented IPv4";
    if (b[h + 9] !== 17) return "Non-UDP";
    const udp = h + ihl;
    if (udp + 8 > limit) return "Truncated UDP";
    if (udp + be(udp + 4) !== limit) return "Invalid UDP length";
    row.source = (vlan ? vlan + " / " : "") + ip(h + 12) + ":" + be(udp)
      + " → " + ip(h + 16) + ":" + be(udp + 2);
    row.payloadStart = udp + 8;
    row.payloadEnd = limit;
    return "";
  }
  let packet = 0;
  for (let start = 24, end; start < b.length; start = end) {
    ++packet;
    const pos = start + 16;
    if (pos > b.length) throw Error("Incomplete PCAP packet header #" + packet);
    const sec = u32(start), part = u32(start + 4);
    const len = u32(start + 8), wire = u32(start + 12);
    end = pos + len;
    if (end > b.length || len > snaplen || len > wire || part >= (nano ? 1e9 : 1e6))
      throw Error("Invalid PCAP record #" + packet);
    const row = {
      packet, start, end, payloadStart: end, payloadEnd: end, source: "",
      clock: sec + "." + String(part).padStart(nano ? 9 : 6, "0"),
      reason: "",
    };
    row.reason = len < wire ? "Truncated frame" : frame(row, pos, end - fcs);
    emit(row);
  }
  return true;
}
