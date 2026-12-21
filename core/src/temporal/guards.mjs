// TU1 works on immutable recording coordinates. No steering or clock diagnosis.
function tuRequire(ok,why){if(!ok)throw Error(why)}
function tuKeys(obj,expected){
 tuRequire(obj && Object.keys(obj).sort().join(',')===expected.split(' ').sort().join(','),'Unexpected report options.')
}
function tuInt(n,lo,hi){return Number.isSafeInteger(n)&&n>=lo&&n<=hi}

export {tuRequire,tuKeys,tuInt};
