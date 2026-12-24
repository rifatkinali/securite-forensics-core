// Recognise recordings that cannot be read by the names of their files, and say what to ask for. See docs/IMPORT.md#other-recorders.
const MAKER = 'The software of the manufacturer can convert it. No sample of the converted text was available, so it may be refused as well.';
const KEEP = 'Keep the original files as they are.';

// The names come from manuals of the makers and from the format notes of vdr-review. A name shows a layout and proves no maker.
const KINDS = [
  [/(^|\/)block\.\d+\.\d+(\.gz)?$|(^|\/)serial\.\d+\.\d+$/, 'This looks like a part of a FURUNO export.', 'The file Track.txt is missing. It holds the times. Choose the whole folder of the export.'],
  [/\.vee$/i, 'This looks like a download of a Danelec recorder.', 'It cannot be read here. In the Danelec program VDR Explorer, “Tools” and “Export Data” write the serial data as text. Do not choose “Export raw data”, because it leaves out the times. No sample of the text was available, so it may be refused as well.'],
  [/(^|\/)L_\d{6}\.log$/i, 'This looks like the folder of a JRC JCY-1900 recorder.', 'It cannot be read here yet. ' + MAKER + ' The messages are in the converted file with DD in its name.'],
  [/(^|\/)L0\d{6}\.log$/i, 'This looks like the folder of a JRC JCY-1800 or JCY-1850 recorder.', 'It cannot be read here yet. ' + MAKER],
  [/(^|\/)\d{6},\d{6},DD,[\d?]+\.\w+$/i, 'This looks like an export with the common file names of voyage data recorders.', 'The files with DD in the name hold the messages, but each maker writes their lines differently, and these cannot be read here yet. The last number in the name can be the IMO number of the ship, so do not publish it.'],
  [/(^|\/)\d{6},\d{6},\d{7,8}\.zip$/i, 'This looks like a recording of a Consilium recorder, with one ZIP file for each minute.', 'It cannot be read here yet. The file with DD in its name inside each ZIP holds the messages. The last number in the name can be the IMO number of the ship, so do not publish it.'],
  [/(^|\/)X-VDR\.xml$/i, 'This looks like the data of an AMI X-VDR.', 'It cannot be read here yet. Each minute is a ZIP file under “Archive” that holds a text file with the messages.'],
  [/(^|\/)(NMEADir\.vdr$|MainNMEA(\/|$))/i, 'This looks like a download of a Rutter recorder.', 'It cannot be read here, and no way to export its messages as text is known. Ask the manufacturer for one with the time in every line.'],
  [/(^|\/)\d{10}\/\d{14}\.dat$/, 'This looks like an export of a Highlander recorder.', 'It cannot be read here yet. Its lines hold only minutes and seconds, and the date is in the name of the file.']
];

// `names` are the files with their folders. Returns the advice or null.
export function adviceFor(names) {
  const paths = names.map(n => String(n).replaceAll('\\', '/'));
  const kind = KINDS.find(([pattern]) => paths.some(p => pattern.test(p)));
  return kind ? `${kind[1]} ${kind[2]} ${KEEP}` : null;
}

// Messages without any time. `bytes` is the start of a file.
export function timeless(bytes) {
  const lines = Array.from(bytes.subarray(0, 32768), b => String.fromCharCode(b)).join('').split(/[\r\n]+/).filter(Boolean);
  return lines.length > 1 && lines.filter(l => /^[$!][A-Z0-9]{3,10},/.test(l)).length * 2 > lines.length
    ? 'It holds messages without the time at which they were recorded. Such a file cannot be compared with anything. Ask for an export with the time in every line. In the Danelec program VDR Explorer, “Export raw data” leaves out the times.' : null;
}
