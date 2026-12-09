/* AI英単語クイズメーカー v1.2
 * GitHub Pages で動作する試作版。
 * 学習者の答え合わせはJavaScriptのみで行います。
 * 作成時のAI判定にはTensorFlow.js MobileNet（ブラウザ内推論）を使用。
 */
'use strict';

const $ = (id) => document.getElementById(id);
const APP_DB = 'ai-english-quiz-maker-v1';
const MAX_QUESTIONS = 100;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_EXPORT_BYTES = 20 * 1024 * 1024;
let published = [];
let edited = null;
let deck = [];
let activeIndex = 0;
let currentMode = 'edit';
let isBusy = false;
let busyMessage = '';
let passed = new Set();
let lastAnswer = null;
let flowerTimer = null;
let pendingAnswerTimer = null;
let keyboardSession = false;
let releaseKeyboardHeightTimer = null;
let modelPromise = null;
let dbPromise = null;
let toastTimer = null;
let lastPersistError = false;
let manualSaveTimer = null;

const ALIASES = {
  airplane: ['airplane','plane','aeroplane','aircraft'],
  train: ['train','railway train'],
  car: ['car','automobile'],
  cat: ['cat','kitten'],
  dog: ['dog','puppy'],
  apple: ['apple'],
  carrot: ['carrot'],
  coffee: ['coffee'],
  cake: ['cake'],
  fish: ['fish'],
  flower: ['flower'],
  orange: ['orange'],
  banana: ['banana'],
  strawberry: ['strawberry'],
  bicycle: ['bicycle','bike'],
  bus: ['bus'],
  boat: ['boat','ship'],
  horse: ['horse'],
  bird: ['bird'],
  tree: ['tree'],
  clock: ['clock'],
  phone: ['phone','telephone'],
  book: ['book'],
  bottle: ['bottle'],
  chair: ['chair'],
  ball: ['ball'],
  umbrella: ['umbrella'],
  shoes: ['shoes','shoe'],
  bread: ['bread'],
  cup: ['cup','mug'],
  keyboard: ['keyboard'],
};

/* MobileNetのImageNetクラスを、小学生にも分かりやすい一般名詞に寄せます。
   認識モデルそのものは英単語教材用に学習されていないため完全ではありません。 */
const RULES = [
  [/(?:granny smith|apple)/i,'apple'],
  [/(?:banana)/i,'banana'],
  [/(?:strawberry)/i,'strawberry'],
  [/(?:orange|lemon)/i,'orange'],
  [/(?:carrot)/i,'carrot'],
  [/(?:espresso|coffee)/i,'coffee'],
  [/(?:cheesecake|cake|trifle)/i,'cake'],
  [/(?:airliner|warplane|airplane|aircraft|airship)/i,'airplane'],
  [/(?:electric locomotive|steam locomotive|passenger car|freight car|bullet train|railway train|train)/i,'train'],
  [/(?:sports car|convertible|minivan|limousine|taxi|jeep|racer|racing car|car wheel|station wagon|beach wagon|automobile|car)/i,'car'],
  [/(?:mountain bike|bicycle-built-for-two|bicycle)/i,'bicycle'],
  [/(?:school bus|trolleybus|bus)/i,'bus'],
  [/(?:tabby|tiger cat|egyptian cat|persian cat|siamese cat|kitten|cat)/i,'cat'],
  [/(?:retriever|terrier|poodle|shepherd|spaniel|beagle|husky|dalmatian|pug|bulldog|chihuahua|rottweiler|dog|shih-tzu|collie|corgi|malamute|affenpinscher|newfoundland)/i,'dog'],
  [/(?:goldfish|clownfish|anemone fish|tench|puffer|sturgeon|lionfish|barracouta|eel|fish)/i,'fish'],
  [/(?:daisy|sunflower|rose|flower|chrysanthemum)/i,'flower'],
  [/(?:sorrel|horse|zebra)/i,'horse'],
  [/(?:parrot|robin|jay|sparrow|magpie|hummingbird|canary|cockatoo|bird)/i,'bird'],
  [/(?:umbrella)/i,'umbrella'],
  [/(?:teacup|coffee mug|mug|cup)/i,'cup'],
  [/(?:water bottle|pop bottle|bottle)/i,'bottle'],
  [/(?:speedboat|lifeboat|canoe|sailboat|catamaran|yawl|ship|boat)/i,'boat'],
  [/(?:book jacket|comic book|book)/i,'book'],
  [/(?:wall clock|analog clock|digital clock|clock)/i,'clock'],
  [/(?:cellular telephone|dial telephone|pay-phone|telephone)/i,'phone'],
  [/(?:folding chair|rocking chair|barber chair|chair)/i,'chair'],
  [/(?:running shoe|sneaker|loafer|sandal|shoe)/i,'shoes'],
  [/(?:bread|bagel|pretzel)/i,'bread'],
  [/(?:keyboard|typewriter keyboard)/i,'keyboard'],
  [/(?:soccer ball|basketball|tennis ball|baseball|volleyball|ball)/i,'ball'],
  [/(?:tree|oak|pine)/i,'tree'],
];

function normalizeText(value) {
  return String(value || '').normalize('NFKC').trim().toLowerCase()
    .replace(/^[\s\.,!?]+|[\s\.,!?]+$/g, '')
    .replace(/^(a |an |the )/, '').replace(/\s+/g,' ');
}
function currentQuestion() { return deck[activeIndex] || null; }
function newId() { return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `q_${Date.now()}_${Math.random().toString(36).slice(2)}`; }
function htmlSafeString(value, max=120) { return String(value ?? '').slice(0,max); }
function toast(message, delay=3300) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, delay);
}
function setBusy(yes, message='画像を認識しています…') {
  isBusy = yes; busyMessage = message;
  $('photoLoading').hidden = !yes;
  $('loadingText').textContent = message;
  $('addBtn').disabled = yes;
  $('analyzeBtn').disabled = yes;
  $('retryBtn').disabled = yes;
  $('replaceBtn').disabled = yes;
  $('removeBtn').disabled = yes;
  $('deleteBtn').disabled = yes;
  $('exportBtn').disabled = yes;
}
function clearFlowerTimer() {
  if (flowerTimer !== null) { clearTimeout(flowerTimer); flowerTimer = null; }
}
function showMode(mode, autofocus=false) {
  keyboardSession=false;
  cancelPendingAnswer();
  clearFlowerTimer();
  currentMode = mode;
  $('editTab').setAttribute('aria-selected',String(mode==='edit'));
  $('playTab').setAttribute('aria-selected',String(mode==='play'));
  $('editPanel').hidden = mode !== 'edit';
  $('playPanel').hidden = mode !== 'play';
  // 詳細の管理欄は「問題を管理」を押すまで閉じる。通常画面での縦スクロールを防止。
  $('teacherArea').hidden = true;
  $('scrollToolsBtn').setAttribute('aria-expanded','false');
  if(mode === 'play') {
    lastAnswer = null;
    passed = new Set();
    $('answerInput').value = '';
    if(autofocus && window.matchMedia('(pointer:fine)').matches) $('answerInput').focus();
  }
  render();
}
function switchQuestion(index) {
  keyboardSession=false;
  cancelPendingAnswer();
  clearFlowerTimer();
  if(!deck.length) return;
  activeIndex = (index + deck.length) % deck.length;
  lastAnswer = null;
  $('answerInput').value = '';
  render();
}
function render() {
  const q = currentQuestion();
  const has = !!q;
  $('photoEmpty').hidden = has;
  $('mainPhoto').hidden = !has;
  if(q) {
    if($('mainPhoto').getAttribute('src') !== q.image) $('mainPhoto').src = q.image;
  } else $('mainPhoto').removeAttribute('src');
  $('photoLoading').hidden = !isBusy;
  $('itemCount').textContent = `（${deck.length}件）`;
  $('analyzeBtn').disabled = isBusy || !has;
  $('retryBtn').disabled = isBusy || !has;
  $('replaceBtn').disabled = isBusy || !has;
  $('removeBtn').disabled = isBusy || !has;
  $('deleteBtn').disabled = isBusy || !has;
  $('checkBtn').disabled = !has || isBusy;
  $('nextBtn').disabled = !has || isBusy;
  if(!q) {
    $('wordFixInput').value = '';
    $('wordFixInput').disabled = true;
    $('confidenceText').textContent = '画像を追加してください。';
  } else {
    const field = $('wordFixInput');
    if(document.activeElement !== field) field.value = q.word || '';
    field.disabled = isBusy;
    $('confidenceText').textContent = q.word ?
      (q.source==='manual' ? '手動で訂正した英単語です。' : `AI予測（推定確率 ${(100*(q.confidence||0)).toFixed(0)}%）・自動判定は誤る場合があります。`) :
      '判定できませんでした。再判定するか、必要に応じて修正できます。';
  }
  const candidates = $('aiCandidates');
  if(candidates){
    const details=Array.isArray(q?.aiCandidates)?q.aiCandidates:[];
    candidates.textContent=details.length ? 'AIの元の判定（上位候補）：'+details.map(c=>`${c.name} ${(c.probability*100).toFixed(1)}%`).join(' ／ ') : 'AIの元の判定はまだ記録されていません。';
  }
  renderFeedback();
  renderList();
}
function renderFeedback() {
  const f = $('feedback');
  const flower = $('correctFlower');
  const correct = currentMode === 'play' && !!currentQuestion() && lastAnswer?.correct === true;
  flower.hidden = !(correct && lastAnswer?.showFlower === true);
  f.className = 'feedback';
  if (!currentQuestion() || lastAnswer === null) { f.textContent = ''; f.hidden = true; return; }
  if (correct) {
    // 見た目には花丸だけ。音声読み上げ用に正解を知らせる。
    f.classList.add('sr-only');
    f.textContent = '正解！';
    f.hidden = false;
  } else {
    f.hidden = false;
    if (lastAnswer.emptyWord) f.textContent = 'AIの判定が未完了です';
    else { f.classList.add('bad'); f.textContent = 'もう一度！'; }
  }
}

function renderList() {
  const list = $('questionList');
  list.replaceChildren();
  if(!deck.length){const p=document.createElement('p');p.className='small';p.textContent='まだ問題がありません。上の「画像を追加する」から始めてください。';list.append(p);return;}
  deck.forEach((q,i)=>{
    const button=document.createElement('button');button.type='button';button.className='list-item'+(i===activeIndex?' active':'');
    button.setAttribute('aria-label',`問題${i+1} ${q.word||'未判定'}を編集`);
    const img = document.createElement('img');img.src=q.image;img.alt='';img.loading='lazy';
    const wrap=document.createElement('span');wrap.style.flex='1';wrap.style.minWidth='0';
    const word=document.createElement('span');word.className='word';word.textContent=q.word||'要確認（未判定）';
    const sub=document.createElement('span');sub.className='sub';sub.textContent=q.source==='manual'?'教員が修正済み':q.word?'AIの推定結果':'AI認識に失敗';
    const order=document.createElement('span');order.className='index';order.textContent=`${i+1}/${deck.length}`;
    wrap.append(word,sub);button.append(img,wrap,order);
    button.addEventListener('click',()=>{switchQuestion(i);window.scrollTo({top:0,behavior:'smooth'});});
    list.append(button);
  });
}

function openDB(){
  if(dbPromise) return dbPromise;
  dbPromise = new Promise((resolve,reject)=>{
    if(!('indexedDB' in window)){reject(new Error('IndexedDBを使用できません'));return;}
    const req=indexedDB.open(APP_DB,1);
    req.onupgradeneeded=()=>{req.result.createObjectStore('app');};
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error || new Error('データベースを開けません'));
  });
  return dbPromise;
}
async function dbGet(key){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('app','readonly');const req=tx.objectStore('app').get(key);
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
  });
}
async function dbSet(key,value){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('app','readwrite');const req=tx.objectStore('app').put(value,key);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  });
}
async function dbDelete(key){
  const db=await openDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('app','readwrite');tx.objectStore('app').delete(key);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);
  });
}
function copyDeck(list){return list.map(q=>({...q,alts:[...(q.alts||[])]}));}
async function makeEdit(){
  if(!edited){edited=copyDeck(published);deck=edited;}
}
async function persist(){
  try{await dbSet('edited',edited);lastPersistError=false;}
  catch(err){
    console.error(err);
    if(!lastPersistError)toast('端末内への保存に失敗しました。JSONを書き出して保存してください。',5500);
    lastPersistError=true;
  }
}
function isValidQuestion(q){
  return q && typeof q==='object' && typeof q.id==='string' && typeof q.image==='string' && /^data:image\/(jpeg|png|webp);base64,/.test(q.image) && q.image.length<4_500_000;
}
function cleanQuestion(q){
  return {id:htmlSafeString(q.id,100),image:q.image,word:htmlSafeString(q.word||'',80).trim(),alts:Array.isArray(q.alts)?q.alts.filter(x=>typeof x==='string').map(x=>htmlSafeString(x,80)).slice(0,10):[],confidence:Math.max(0,Math.min(1,Number(q.confidence)||0)),source:q.source==='manual'?'manual':'ai',aiCandidates:Array.isArray(q.aiCandidates)?q.aiCandidates.filter(x=>x&&typeof x.name==='string').slice(0,5).map(x=>({name:htmlSafeString(x.name,100),probability:Math.max(0,Math.min(1,Number(x.probability)||0))})):[]};
}
async function loadPublished(){
  try {
    const res=await fetch(`questions.json?reload=${Date.now()}`,{cache:'no-store'});
    if(!res.ok) return [];
    const payload=await res.json();
    const items=Array.isArray(payload)?payload:(payload&&payload.questions);
    return Array.isArray(items)?items.filter(isValidQuestion).slice(0,MAX_QUESTIONS).map(cleanQuestion):[];
  } catch(err){console.info('公開用JSONを読み込めませんでした',err);return [];}
}
async function init(){
  published=await loadPublished();
  try{
    const saved=await dbGet('edited');
    if(Array.isArray(saved))edited=saved.filter(isValidQuestion).slice(0,MAX_QUESTIONS).map(cleanQuestion);
  }catch(err){console.warn('端末内の保存データの読み込みをスキップ',err);}
  deck=edited || published;
  if(published.length && !edited) currentMode='play';
  showMode(currentMode);
}

function loadScript(src){
  return new Promise((resolve,reject)=>{
    const script=document.createElement('script');script.src=src;script.async=true;
    script.onload=resolve;script.onerror=()=>reject(new Error('AIライブラリを読み込めません。インターネット接続を確認してください。'));
    document.head.append(script);
  });
}
async function loadModel(){
  if(modelPromise)return modelPromise;
  modelPromise=(async()=>{
    $('aiNotice').textContent='AIモデルを準備中です。初回は少しデータを読み込みます…';
    if(!window.tf)await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js');
    if(!window.mobilenet)await loadScript('https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js');
    const model=await window.mobilenet.load({version:2,alpha:1.0});
    $('aiNotice').textContent='AI画像認識モデルの準備ができました。写真を追加すると自動判定します。';
    return model;
  })().catch(err=>{
    modelPromise=null;
    $('aiNotice').textContent=`AIモデルの読み込みに失敗しました：${err.message}`;
    throw err;
  });
  return modelPromise;
}
// モデルの上位候補から「最もそれらしい」単語を無理に決めない。
// MobileNetが特定の物体だと十分に判断できない場合、未判定のまま先生に確認してもらう。
function convertPredictions(predictions){
  const ordered=(predictions||[]).map(p=>({
    name:String(p.className||''),probability:Math.max(0,Number(p.probability)||0)
  })).sort((a,b)=>b.probability-a.probability);
  const top=ordered[0]?.probability||0;
  const candidates=ordered.slice(0,5);
  // 低確率の第12候補を採用しない。少なくとも上位5候補・12%以上、
  // 最有力候補の45%以上の相対確率が必要（安全側の暫定基準）。
  for(const pred of ordered.slice(0,5)){
    if(pred.probability<0.12 || pred.probability<top*0.45)continue;
    for(const [rule,word] of RULES){
      if(rule.test(pred.name)) return {word,confidence:pred.probability,candidates};
    }
  }
  return {word:'',confidence:0,candidates};
}

async function analyzeImage(q){
  setBusy(true,'AIが画像を確認しています…');
  try{
    const model=await loadModel();
    const image=new Image();
    image.decoding='async';
    image.src=q.image;
    await image.decode();
    const predictions=await model.classify(image,12);
    const result=convertPredictions(predictions);
    q.aiCandidates=result.candidates;
    q.word=result.word;
    q.alts=ALIASES[result.word]||[];
    q.confidence=result.confidence;
    q.source='ai';
    if(q.word){toast(`AIの推定：${q.word}（正しいか確認してください）`,3900);}
    else toast('今回のモデルでは英単語を認識できませんでした。',4500);
  }catch(err){
    console.error(err);
    q.word='';q.alts=[];q.source='ai';q.confidence=0;q.aiCandidates=[];
    toast(`認識できませんでした：${err.message}`,5600);
  }finally{
    setBusy(false);
    await persist();
    render();
  }
}
function convertFileToJpeg(file){
  return new Promise((resolve,reject)=>{
    if(file.size>MAX_UPLOAD_BYTES){reject(new Error('25MB以下の画像を選んでください'));return;}
    const url=URL.createObjectURL(file);
    const img=new Image();
    img.onload=()=>{
      try{
        const scale=Math.min(1,900/Math.max(img.naturalWidth,img.naturalHeight));
        const w=Math.max(1,Math.round(img.naturalWidth*scale));
        const h=Math.max(1,Math.round(img.naturalHeight*scale));
        const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
        const ctx=canvas.getContext('2d',{alpha:false});
        ctx.fillStyle='#fff';ctx.fillRect(0,0,w,h);
        ctx.drawImage(img,0,0,w,h);
        const data=canvas.toDataURL('image/jpeg',.80);
        resolve(data);
      }catch(err){reject(err);}finally{URL.revokeObjectURL(url);}
    };
    img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('画像を読み込めませんでした（対応形式を確認してください）'));};
    img.src=url;
  });
}
async function addPhotos(files,replace=false){
  if(isBusy)return;
  const images=[...files].filter(f=>f.type.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
  if(!images.length){toast('画像ファイルを選択してください');return;}
  if(replace && !currentQuestion())return;
  if(!replace && deck.length+images.length>MAX_QUESTIONS){toast(`問題は最大${MAX_QUESTIONS}件までです`);return;}
  await makeEdit();
  for(let i=0;i<(replace?1:images.length);i++){
    const file=images[i];
    setBusy(true,`画像を準備中… ${i+1}/${images.length}`);
    try {
      const image=await convertFileToJpeg(file);
      let q;
      if(replace){q=currentQuestion();q.image=image;q.word='';q.alts=[];q.confidence=0;q.source='ai';q.aiCandidates=[];}
      else{q={id:newId(),image,word:'',alts:[],confidence:0,source:'ai',aiCandidates:[]};edited.push(q);deck=edited;activeIndex=edited.length-1;}
      await persist();
      render();
      await analyzeImage(q);
    } catch(err){toast(`画像の追加に失敗：${err.message}`,4400);console.warn(err);}
    finally{setBusy(false);render();}
  }
}
async function deleteCurrent(){
  if(!currentQuestion()||isBusy)return;
  if(!confirm('表示している問題を削除しますか？'))return;
  await makeEdit();
  edited.splice(activeIndex,1);
  deck=edited;
  activeIndex=Math.max(0,Math.min(activeIndex,deck.length-1));
  lastAnswer=null;
  await persist();render();toast('問題を削除しました');
}
// 英単語の修正は「確定」やフォーカス移動を待たず、入力と同時に採点データへ反映する。
// 保存だけ短く遅延し、iPhoneで即座に「クイズで遊ぶ」を押しても前の判定を使わない。
function updateManualWordImmediately(){
  const q=currentQuestion();
  if(!q || isBusy || currentMode!=='edit')return false;
  const normalized=normalizeText($('wordFixInput').value);
  if(q.word===normalized)return false;
  if(!edited){edited=copyDeck(published);deck=edited;}
  const editable=currentQuestion();
  editable.word=normalized;
  editable.alts=ALIASES[normalized]||[];
  editable.source='manual';
  editable.confidence=0;
  if(manualSaveTimer!==null)clearTimeout(manualSaveTimer);
  manualSaveTimer=setTimeout(()=>{
    manualSaveTimer=null;
    persist();
  },350);
  return true;
}
async function saveManualWord(){
  const changed=updateManualWordImmediately();
  if(manualSaveTimer!==null){clearTimeout(manualSaveTimer);manualSaveTimer=null;}
  if(edited)await persist();
  if(currentMode==='edit')render();
  if(changed && currentQuestion()?.word)toast(`正解を ${currentQuestion().word} に変更しました`,2400);
}
// iPhoneのソフトウェアキーボード表示中に100dvhが変わると、ノートとボタンが上下に動く。
// 入力開始時の画面高を保持し、キーボードが閉じてから固定を解除する。
function freezeKeyboardLayout(){
  if(!window.matchMedia('(max-width:520px) and (orientation:portrait) and (pointer:coarse)').matches)return;
  if(releaseKeyboardHeightTimer!==null){clearTimeout(releaseKeyboardHeightTimer);releaseKeyboardHeightTimer=null;}
  if(!document.documentElement.style.getPropertyValue('--quiz-view-height')){
    document.documentElement.style.setProperty('--quiz-view-height',`${window.innerHeight}px`);
  }
}
function unfreezeKeyboardLayoutSoon(){
  if(releaseKeyboardHeightTimer!==null)clearTimeout(releaseKeyboardHeightTimer);
  // iOSのキーボード閉鎖アニメーションが終わるまでレイアウトを固定。
  releaseKeyboardHeightTimer=setTimeout(()=>{
    document.documentElement.style.removeProperty('--quiz-view-height');
    releaseKeyboardHeightTimer=null;
  },520);
}
function cancelPendingAnswer(){
  if(pendingAnswerTimer!==null){clearTimeout(pendingAnswerTimer);pendingAnswerTimer=null;}
}
function finishAnswerCheck(q,typed){
  if(q!==currentQuestion() || isBusy)return;
  clearFlowerTimer();
  if(!q.word){lastAnswer={correct:false,emptyWord:true};renderFeedback();return;}
  const accepted=new Set([q.word,...(q.alts||[])].map(normalizeText));
  const correct=accepted.has(typed);
  lastAnswer={correct,showFlower:correct};
  if(correct){
    passed.add(q.id);
    const stamp=$('correctFlower');
    stamp.style.animation='none';
    void stamp.offsetWidth;
    stamp.style.animation='';
    const answerState=lastAnswer;
    flowerTimer=setTimeout(()=>{
      if(lastAnswer===answerState){lastAnswer.showFlower=false;renderFeedback();}
      flowerTimer=null;
    },4100);
  }
  renderFeedback();
}
function checkAnswer(){
  const q=currentQuestion();if(!q || isBusy)return;
  const typed=normalizeText($('answerInput').value);
  if(!typed){toast('英単語を入力してください');return;}
  cancelPendingAnswer();
  const hadKeyboard=keyboardSession;
  keyboardSession=false;
  if(document.activeElement===$('answerInput'))$('answerInput').blur();
  if(hadKeyboard){
    // 花丸はキーボードが完全に消え、表示領域が安定してから出す。
    pendingAnswerTimer=setTimeout(()=>{
      pendingAnswerTimer=null;
      finishAnswerCheck(q,typed);
    },650);
  }else finishAnswerCheck(q,typed);
}

function nextQuestion(){
  if(!deck.length)return;
  if(activeIndex===deck.length-1){
    const score=passed.size;
    toast(`最後の問題です！ ${deck.length}問中 ${score}問正解。最初に戻ります。`,4500);
    passed=new Set();
  }
  switchQuestion(activeIndex+1);
}
function exportJSON(){
  if(!deck.length){toast('書き出す問題がありません');return;}
  const items=deck.filter(q=>q.word&&q.image).map(cleanQuestion);
  if(!items.length){toast('正解の英単語が決まった問題がありません');return;}
  if(items.length!==deck.length && !confirm(`未判定の問題を除いた${items.length}問だけ書き出します。よろしいですか？`))return;
  const payload={format:'ai-english-quiz-maker',version:1,exportedAt:new Date().toISOString(),questions:items};
  const json=JSON.stringify(payload);
  if(json.length>MAX_EXPORT_BYTES){toast('問題集の容量が大きすぎます。画像数を減らしてください。',4800);return;}
  const blob=new Blob([json],{type:'application/json'});
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download='questions.json';document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
  toast(`${items.length}問を questions.json として保存しました`,4000);
}
async function importJSON(file){
  try{
    if(file.size>MAX_EXPORT_BYTES){toast('JSONファイルが大きすぎます');return;}
    const raw=JSON.parse(await file.text());
    const items=Array.isArray(raw)?raw:raw?.questions;
    if(!Array.isArray(items)||items.length>MAX_QUESTIONS||items.some(q=>!isValidQuestion(q))) throw new Error('対応する問題集データではありません');
    if(!confirm(`${items.length}問の問題集を読み込みます。現在この端末で編集した問題集は置き換わります。よろしいですか？`))return;
    edited=items.map(cleanQuestion);deck=edited;activeIndex=0;passed=new Set();lastAnswer=null;
    await persist();showMode('edit');toast('問題集を読み込みました');
  }catch(err){toast(`読み込めませんでした：${err.message}`,5200);}
}
async function resetToPublished(){
  if(!confirm('この端末の編集中の問題集を消し、GitHubにある公開版に戻しますか？'))return;
  try{await dbDelete('edited');}catch(err){console.warn(err);}
  edited=null;published=await loadPublished();deck=published;activeIndex=0;passed=new Set();lastAnswer=null;
  showMode(published.length?'play':'edit');toast('公開版に戻しました');
}

$('editTab').addEventListener('click',()=>showMode('edit'));
$('playTab').addEventListener('click',()=>showMode('play'));
$('addBtn').addEventListener('click',()=>$('photosInput').click());
$('photosInput').addEventListener('change',async e=>{if(e.target.files?.length)await addPhotos(e.target.files);e.target.value='';});
$('replaceBtn').addEventListener('click',()=>$('replaceInput').click());
$('replaceInput').addEventListener('change',async e=>{if(e.target.files?.length)await addPhotos(e.target.files,true);e.target.value='';});
$('analyzeBtn').addEventListener('click',()=>{const q=currentQuestion();if(q&&!isBusy)analyzeImage(q);});
$('retryBtn').addEventListener('click',()=>{const q=currentQuestion();if(q&&!isBusy)analyzeImage(q);});
$('deleteBtn').addEventListener('click',deleteCurrent);
$('removeBtn').addEventListener('click',deleteCurrent);
$('scrollToolsBtn').addEventListener('click',()=>{
  const area=$('teacherArea');
  const opening=area.hidden;
  area.hidden=!opening;
  $('scrollToolsBtn').setAttribute('aria-expanded',String(opening));
  if(opening) requestAnimationFrame(()=>area.scrollIntoView({behavior:'smooth',block:'start'}));
  else window.scrollTo({top:0,behavior:'instant'});
});
$('wordFixInput').addEventListener('input',updateManualWordImmediately);
$('wordFixInput').addEventListener('change',saveManualWord);
$('wordFixInput').addEventListener('blur',saveManualWord);
$('answerForm').addEventListener('submit',e=>{e.preventDefault();checkAnswer();});
$('checkBtn').addEventListener('click',checkAnswer);
$('nextBtn').addEventListener('click',nextQuestion);
$('answerInput').addEventListener('focus',()=>{
  keyboardSession=window.matchMedia('(pointer:coarse)').matches;
  freezeKeyboardLayout();
});
$('answerInput').addEventListener('blur',unfreezeKeyboardLayoutSoon);
$('answerInput').addEventListener('input',()=>{cancelPendingAnswer();lastAnswer=null;renderFeedback();});
$('exportBtn').addEventListener('click',exportJSON);
$('importBtn').addEventListener('click',()=>$('jsonInput').click());
$('jsonInput').addEventListener('change',async e=>{if(e.target.files?.length)await importJSON(e.target.files[0]);e.target.value='';});
$('resetBtn').addEventListener('click',resetToPublished);
$('helpBtn').addEventListener('click',()=>$('helpModal').hidden=false);
$('closeHelpBtn').addEventListener('click',()=>$('helpModal').hidden=true);
$('helpModal').addEventListener('click',e=>{if(e.target===$('helpModal'))$('helpModal').hidden=true;});
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('helpModal').hidden=true;});
init();
