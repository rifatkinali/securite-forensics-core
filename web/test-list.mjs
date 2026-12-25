// Check the form for the list of the ship. What it saves must be read by the report on control commands. Usage: node web/test-list.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { compareShip, readShip } from '../tools/ship.mjs';
import { page } from './build.mjs';
import { CHOICES, EXAMPLE, FIELDS, check, openList, writeInventory, writeList } from './list.mjs';

const [UNKNOWN, COMMANDS, READS, DEVICE, BOTH, OTHER] = CHOICES.role, unit = (role, address, name = 'X') => ({ name, role, address });
const errors = data => check(data).errors.map(e => [e.kind, e.row, e.message]);

// The example is complete, the tool reads it, and it opens unchanged.
assert.deepEqual([check(EXAMPLE).errors, check(EXAMPLE).open], [[], []]);
const saved = writeList(EXAMPLE), ship = readShip(saved);
assert.deepEqual(ship.computers.get('10.10.0.2'), { name: 'Engine control room computer', commands: true });
assert.equal(ship.devices.get('10.10.0.11').name, 'Propulsion control');
assert.equal(ship.places.get('10.10.0.11 register 1'), 'Propulsion on or off (1 = on, 0 = off)');
assert.equal(ship.works[0].to - ship.works[0].from, 3 * 3600);
assert.equal(openList(saved).changed, false);
assert.equal(writeList(openList(saved).data), saved);
assert.equal(writeList(openList('\ufeff' + saved.replaceAll('\n', '\r\n')).data), saved);
assert.equal(openList(saved.replace('10.10.0.2, commands', '10.10.0.3, commands')).changed, true);

// Each role gives its own lines. An unknown one gives none, so the report does not call the computer allowed.
const roles = readShip(writeList({ equipment: [unit(COMMANDS, '10.0.0.1 10.0.1.1'), unit(READS, '10.0.0.2'), unit(DEVICE, '10.0.0.3'), unit(BOTH, '10.0.0.4'), unit(UNKNOWN, '10.0.0.5'), unit(OTHER, '10.0.0.6')] }));
assert.deepEqual([...roles.computers].map(([a, c]) => [a, c.commands]), [['10.0.0.1', true], ['10.0.1.1', true], ['10.0.0.2', false], ['10.0.0.4', true]]);
assert.deepEqual([...roles.devices.keys()], ['10.0.0.3', '10.0.0.4']);
assert.deepEqual(compareShip(roles, new Map([['10.0.0.5', [1]], ['10.0.0.4', [1]]]), 0, 2).map(x => x.status), ['unlisted', 'allowed']);
assert.match(check({ equipment: [unit(UNKNOWN, '10.0.0.5')] }).open[0].message, /not known/);
assert.match(check({ equipment: [unit(DEVICE, '')] }).open[0].message, /Without its network address/);

// Mistakes stay with their entry, also the second of two equal addresses. Empty rows do not count.
assert.deepEqual(errors({ equipment: [{}, unit(COMMANDS, '10.0.0.1'), unit(READS, '010.000.000.001'), unit(DEVICE, '10.0.0.300')] }), [['equipment', 1, 'This entry is there twice.'], ['equipment', 2, '“10.0.0.300” is not an address as the report prints it.']]);
assert.deepEqual(errors({ equipment: [{ maker: 'A' }] }), [['equipment', 0, 'Give it a name.']]);
assert.equal(errors({ registers: [{ address: '10.0.0.3', number: '70000', meaning: 'x' }] }).length, 1);
assert.equal(errors({ registers: [{ address: '10.0.0.3', number: '1' }] })[0][2], 'Write what it does.');
const job = { from: '2026-03-14 09:00', to: '2026-03-14 12:30', zone: '+03:00', what: 'Visit' };
assert.deepEqual(errors({ work: [job, { ...job, to: '2026-03-14 08:00' }, { ...job, zone: '' }, { ...job, from: '' }] }).map(e => e[1]), [1, 2, 3]);
assert.throws(() => writeList({ equipment: [{ maker: 'A' }] }), /Correct the marked entries/);
assert.throws(() => writeList({ equipment: [{}] }), /still empty/);

// Quotes, separators, line breaks and other alphabets in a name do not move a field or add a line.
const odd = writeList({ equipment: [unit(COMMANDS, '10.0.0.1', '"Dümen"; köprü, sancak,\ncomputer, 10.0.0.9, commands, y')], registers: [{ address: '10.0.0.3', unit: '7', type: 'output', number: '2', meaning: 'Pump; 1 = on' }], work: [{ ...job, how: CHOICES.how[1] }] });
assert.deepEqual([...readShip(odd).computers.keys()], ['10.0.0.1']);
assert.match(readShip(odd).computers.get('10.0.0.1').name, /^'Dümen'; köprü, sancak/);
assert.equal(readShip(odd).places.get('10.0.0.3 unit 7 coil 2'), 'Pump; 1 = on');
assert.equal(readShip(odd).works[0].what, 'Visit (remote connection)');
assert.equal(openList(odd).changed, false);

// Files that do not come from the form.
assert.throws(() => openList('computer, 10.0.0.1, reads, X'), /not saved by this form/);
assert.throws(() => openList('# form {'), /damaged/);
assert.throws(() => openList('# form {"version":2}'), /another version/);
assert.throws(() => openList('# form null'), /another version/);
assert.deepEqual(openList('# form {"version":1,"equipment":[null,3,{"name":"A","role":"x","other":1}]}').data.equipment.map(e => [e.name, e.role, e.other]), [['A', UNKNOWN, undefined]]);

// The tables for a spreadsheet hold no formula.
const table = writeInventory({ equipment: [unit(DEVICE, '10.0.0.1', '=1+1 "A"')] }, 'equipment').split('\r\n');
assert.equal(table[0].split(';').length, FIELDS.equipment.length);
assert.ok(table[1].startsWith('"\'=1+1 ""A"""'));

// The stored page is the one that these sources make. Its own copy of the code works, and it cannot reach the network.
const stored = readFileSync(new URL('../docs/ship-list.html', import.meta.url), 'utf8');
assert.ok(stored === page('list'), 'docs/ship-list.html is out of date. Run: node web/build.mjs list > docs/ship-list.html');
assert.match(stored, /default-src 'none'/);
const code = stored.slice(stored.indexOf('<script>') + 8, stored.indexOf('const { CHOICES,'));
assert.equal(vm.runInNewContext(`${code}; const m = $load('web/list.mjs'); m.writeList(m.EXAMPLE)`, { TextDecoder, TextEncoder, Uint8Array }), saved);
console.log('List of the ship: roles, mistakes, odd names, opening again, tables and the stored page pass.');
