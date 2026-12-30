// The Saved builds window: save the build shown, and load, replace or delete a saved one (saved-builds.js keeps them).
import {createSavedBuildStore,savedScoringNote} from './saved-builds.js?v=7386909f8bbf0ef6';
import {$,esc} from './ui/dom.js?v=7386909f8bbf0ef6';
import {openDialog} from './ui/dialog.js?v=7386909f8bbf0ef6';
import {fmt,plural} from './ui/format.js?v=7386909f8bbf0ef6';
import {t} from './ui/i18n.js?v=7386909f8bbf0ef6';

/** `current()`: the build on screen and what to add to its name; `apply(build,mismatch)`: load one into the page. Returns what opens the window. */
export function createSavedBuildsWindow({name,modeName,current,apply,setBusy,status}){
 const savedBuilds=createSavedBuildStore();
 let saveDraft=null;
 function show(build,suffix=''){
  saveDraft=structuredClone(build);
  $('save-build-name').value=[name(build.weapon_id),t(suffix)].filter(Boolean).join(' - ');
  $('save-build-context').textContent=[name(build.weapon_id),modeName(build.mode),plural(build.config.length,'{n} attachment','{n} attachments')].join(', ');
  $('saved-build-status').textContent='';renderSavedBuilds();openDialog($('saved-builds-dialog'));
 }
 function renderSavedBuilds(){
  const rows=savedBuilds.list();
  $('saved-build-list').innerHTML=rows.length?rows.map(row=>`<article class="saved-build-row"><div><strong>${esc(row.error?t(row.name):row.name)}</strong><small>${esc(row.error?t(row.error):`${name(row.build.weapon_id)}, ${modeName(row.build.mode)}`)}</small></div><div class="saved-build-actions">${row.error?'':`<button data-load-build="${esc(row.id)}">${esc(t('Load'))}</button><button data-replace-build="${esc(row.id)}" title="${esc(t('Replace this saved build with the build shown above'))}">${esc(t('Replace'))}</button>`}<button data-delete-build="${esc(row.id)}">${esc(t('Delete'))}</button></div></article>`).join(''):`<p class="helper">${esc(t('No saved builds yet.'))}</p>`;
  $('saved-build-storage').textContent=t('Cookie storage: {used} of {all} KB',{used:fmt(savedBuilds.usage()/1024),all:fmt(savedBuilds.capacity/1024)});
  $('saved-build-list').querySelectorAll('[data-load-build]').forEach(button=>button.onclick=()=>loadSavedBuild(button.dataset.loadBuild));
  $('saved-build-list').querySelectorAll('[data-replace-build]').forEach(button=>button.onclick=()=>{
   try{const old=savedBuilds.read(button.dataset.replaceBuild);savedBuilds.save(saveDraft,old.name,old.id);renderSavedBuilds();$('saved-build-status').textContent=t('Updated {name}.',{name:old.name});}catch(error){$('saved-build-status').textContent=t(error.message);}
  });
  $('saved-build-list').querySelectorAll('[data-delete-build]').forEach(button=>button.onclick=()=>{
   try{savedBuilds.remove(button.dataset.deleteBuild);renderSavedBuilds();$('saved-build-status').textContent=t('Saved build deleted.');}catch(error){$('saved-build-status').textContent=t(error.message);}
  });
 }
 async function loadSavedBuild(id){
  setBusy(true);$('saved-build-status').textContent=t('Loading the build…');
  try{const saved=savedBuilds.read(id);await apply(saved.build,t('This build no longer matches the catalog. The saved copy was kept.'));status(`${t('Loaded {name}.',{name:saved.name})} ${t(savedScoringNote(saved.build).trim())}`);}
  catch(error){$('saved-build-status').textContent=t(error.message);}finally{setBusy(false);}
 }
 $('open-saved-builds').onclick=()=>show(...current());
 $('save-build-form').onsubmit=event=>{
  event.preventDefault();
  try{const saved=savedBuilds.save(saveDraft,$('save-build-name').value);renderSavedBuilds();$('saved-build-status').textContent=t('Saved {name}.',{name:saved.name});}catch(error){$('saved-build-status').textContent=t(error.message);}
 };
 return show;
}
