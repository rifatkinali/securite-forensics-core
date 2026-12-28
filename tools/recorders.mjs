// Recognise recordings that cannot be read by the names of their files, and say what to ask for. See docs/IMPORT.md#other-recorders.
const MAKER = 'The software of the manufacturer can convert it. No sample of the converted text was available, so it may be refused as well.';
const JRC = 'The recorder import (tools/vdr.mjs) and the page can read such files, but this one was not recognised. Choose the whole folder “Log”, because the names of the folders in it hold the date. ';
const KEEP = 'Keep the original files as they are.';

// The names come from manuals of the makers and from the format notes of vdr-review. A name shows a layout and proves no maker.
const KINDS = [
  [/(^|\/)block\.\d+\.\d+(\.gz)?$|(^|\/)serial\.\d+\.\d+$/, 'This looks like a part of a FURUNO export.', 'The file Track.txt is missing. It holds the times. Choose the whole folder of the export.'],
  [/\.vee$/i, 'This looks like a download of a Danelec recorder.', 'The recorder import (tools/vdr.mjs) and the page can read it, on its own. If they refuse it: in the Danelec program VDR Explorer, “Tools” and “Export Data” write the serial data as text. Do not choose “Export raw data”, because it leaves out the times. No sample of the text was available, so it may be refused as well.'],
  [/(^|\/)\d{12}\/L_\d{6}\.log$/i, 'This looks like the folder of a JRC JCY-1900 recorder.', JRC + MAKER + ' The messages are in the converted file with DD in its name.'],
  [/(^|\/)L\d{7}\.log$/i, 'This looks like the folder of a JRC JCY-1800 or JCY-1850 recorder.', JRC + MAKER],
  [/(^|\/)\d{6},\d{6},DD,[\d?]+\.\w+$/i, 'This looks like an export with the common file names of voyage data recorders.', 'The files with DD in the name hold the messages, but each maker writes their lines differently. Two layouts can be read: lines such as 2026/01/01 00:00:00.100,01,$GPGGA,… and files .dat with a line such as “Time : 2026-01-01 00:00:00.100” before the messages. This file has another one. The last number in the name can be the IMO number of the ship, so do not publish it.'],
  [/(^|\/)\d{6},\d{6},\d{7,8}\.zip$/i, 'This looks like a recording of a Consilium recorder, with one ZIP file for each minute.', 'It cannot be read here yet. The file with DD in its name inside each ZIP holds the messages. The last number in the name can be the IMO number of the ship, so do not publish it.'],
  [/(^|\/)X-VDR\.xml$|(^|\/)Archive\/\d{8}\/\d\d00\//i, 'This looks like the data of an AMI X-VDR.', 'It cannot be read here yet. Each minute is a ZIP file under “Archive” that holds a text file with the messages.'],
  [/(^|\/)(NMEADir\.vdr$|MainNMEA(\/|$))/i, 'This looks like a download of a Rutter recorder.', 'It cannot be read here, and no way to export its messages as text is known. Ask the manufacturer for one with the time in every line.'],
  [/(^|\/)\d{10}\/\d{14}\.dat$/i, 'This looks like an export of a Highlander recorder.', 'It cannot be read here yet. Its lines hold only minutes and seconds, and the date is in the name of the file.']
];

// `names` are the files with their folders. Returns the advice with the name of the file that led to it, or null. `all` are the names
// beside them, to see whether the export of a FURUNO recorder is complete.
export function adviceFor(names, all = names) {
  const paths = names.map(n => String(n).replaceAll('\\', '/'));
  const kind = KINDS.find(([pattern]) => paths.some(p => pattern.test(p)));
  if (!kind) return null;
  const path = paths.find(p => kind[0].test(p)), track = kind === KINDS[0] && all.map(n => String(n).replaceAll('\\', '/')).find(p => /(^|\/)track\.txt$/i.test(p));
  if (!track) return `${kind[1]} The file ${path} shows it. ${kind[2]} ${KEEP}`;
  return `This looks like a FURUNO export. ${track.endsWith('Track.txt') ? `The recorder import (tools/vdr.mjs) and the page read the folder that holds ${track}.` : `The file with the times is ${track}. The tools look for the name Track.txt, so copy the export and write the name so in the copy.`} ${KEEP}`;
}

// Messages without a time in front of them. `bytes` is the start of a file.
export function timeless(bytes) {
  const lines = Array.from(bytes.subarray(0, 32768), b => String.fromCharCode(b)).join('').split(/[\r\n]+/).filter(Boolean);
  if (lines.length < 2 || lines.filter(l => /^[$!][A-Z0-9]{3,10},/.test(l)).length * 2 <= lines.length) return null;
  const elsewhere = lines.some(l => /\d\d:\d\d:\d\d|,\d{10}(\.\d+)?$/.test(l) || /\d{6}/.test(l.replace(/[$!][A-Z0-9]{3,10},[^*]*(\*[0-9A-Fa-f]{2})?/g, '')));
  return 'Its lines begin with the message. The tools need the time of recording in front of it, in every line. ' + (elsewhere ? 'The file seems to hold times in another place, and this layout cannot be read.'
    : 'No other time was found in the first lines. Ask for an export with the time in every line. In the Danelec program VDR Explorer, “Export raw data” leaves out the times.');
}
