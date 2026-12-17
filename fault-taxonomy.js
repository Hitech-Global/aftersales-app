// Candidate dictionary, not connected to production forms or workflows.
'use strict';
const freeze = xs => Object.freeze(xs);
const COMMON = freeze(['power','connection','physical_damage','performance','other','unknown']);
const GROUPS = Object.freeze({
  mouse: freeze(['button','double_click','scroll','cursor_sensor','rgb','software','battery_charge']),
  keyboard: freeze(['key_input','switch','rgb','software','battery_charge']),
  headset: freeze(['audio','microphone','channel_imbalance','battery_charge','software']),
  speaker: freeze(['audio','channel_imbalance','rgb','battery_charge']),
  gamepad: freeze(['button','stick_drift','trigger','vibration','battery_charge','software']),
  storage: freeze(['recognition','read_write','format','data_loss','capacity','speed']),
  mousepad: freeze(['surface','edge','rgb']),
  camera: freeze(['image','recording','storage_recognition','battery_charge','software'])
});
// Only explicit category values. No SKU-prefix, brand or description inference.
// Candidate aliases require verification against the authoritative PSI category catalog.
const ALIASES = Object.freeze({
  'gaming mouse':'mouse','office mouse':'mouse','mouse':'mouse',
  'gaming keyboard':'keyboard','office keyboard':'keyboard','keyboard':'keyboard',
  'headset':'headset','headphones':'headset','speaker':'speaker','speakers':'speaker',
  'gamepad':'gamepad','game controller':'gamepad','mouse pad':'mousepad','mousepad':'mousepad',
  'ssd':'storage','usb flash drive':'storage','memory card':'storage','storage':'storage',
  'action camera':'camera','camera':'camera'
});
function normalize(s){return typeof s==='string'?s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'';}
function getFaultOptions({lookupStatus, category} = {}){
  const key = lookupStatus==='matched' ? normalize(category) : '';
  const group = Object.hasOwn(ALIASES,key) ? ALIASES[key] : null;
  return {group, state:lookupStatus!=='matched'?'unavailable':group?'matched':'unmapped',
    options: [...new Set([...(group?GROUPS[group]:[]),...COMMON])]};
}
// Existing handling reason, inspection result and workflow status are never read or written.
module.exports = {getFaultOptions};

