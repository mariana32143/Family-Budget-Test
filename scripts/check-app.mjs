import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const localeCode=fs.readFileSync('i18n.js','utf8');
const localeVM=vm.createContext({});
vm.runInContext(localeCode,localeVM);
const uiText=vm.runInContext("source=>translateUiText(source,'ru')",localeVM);
const uiLocale=()=> 'ru-RU';
const createTestContext=(sandbox={})=>vm.createContext(Object.assign(sandbox,{uiText,uiLocale}));
const runTestContext=(code,sandbox={})=>vm.runInNewContext(code,Object.assign(sandbox,{uiText,uiLocale}));

const html = fs.readFileSync('index.html', 'utf8');
const sw = fs.readFileSync('sw.js', 'utf8');
const manifestText = fs.readFileSync('manifest.json', 'utf8');
const manifest = JSON.parse(manifestText);
const rules = fs.readFileSync('firestore.rules', 'utf8');

const moduleScripts = [...html.matchAll(/<script\s+type=["']module["']\s*>([\s\S]*?)<\/script>/gi)];
assert.equal(moduleScripts.length, 1, 'Expected exactly one app module script');
new vm.Script(moduleScripts[0][1], { filename: 'index.html:inline-module.js' });
new vm.Script(sw, { filename: 'sw.js' });

assert.ok(manifest.name, 'Manifest name is required');
assert.ok(manifest.short_name, 'Manifest short_name is required');
assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, 'Manifest icons are required');
for (const icon of manifest.icons) {
  assert.ok(fs.existsSync(icon.src.replace(/^\.\//, '')), `Missing manifest icon: ${icon.src}`);
}

assert.ok(!html.includes('allow read, write: if true'), 'Unsafe Firestore rules found');
assert.ok(!html.includes('bard-frontend.firebaseapp.com'), 'Temporary host Firebase config found');
assert.ok(!html.includes('__initial_auth_token'), 'Temporary host token injection found');
assert.ok(!html.includes('snapshot: spaceObj'), 'Financial snapshot found in invitation payload');
assert.ok(!rules.includes('allow read, write: if true'), 'Unsafe Firestore rules found');
assert.ok(rules.includes('allow list: if false'), 'Firestore collection listing must be disabled');
assert.ok(rules.includes('request.auth != null'), 'Firestore reads/writes must require authentication');
assert.ok(rules.includes('room_[a-f0-9]{64}'), 'Firestore rule must restrict access to hashed room IDs');

const staticIds = new Set([...html.matchAll(/\bid=["']([^"']+)["']/g)].map(match => match[1]));
const referencedIds = new Set([...moduleScripts[0][1].matchAll(/getElementById\(["']([^"']+)["']\)/g)].map(match => match[1]));

assert.ok(html.includes('.bottom-nav-inner'), 'Bottom navigation layout styles are missing');
assert.ok(html.includes('grid-template-columns: repeat(5, minmax(0, 1fr))'), 'Bottom navigation must use five horizontal columns');
assert.ok(html.includes('class="bottom-nav-inner max-w-xl mx-auto px-1 pt-1.5"'), 'Bottom navigation container class is missing');
assert.ok(!html.includes('text-indigo-900>\n          <svg'), 'Malformed first navigation pill class attribute found');
const missingIds = [...referencedIds].filter(id => !staticIds.has(id));
assert.deepEqual(missingIds, [], `Missing static DOM ids: ${missingIds.join(', ')}`);

assert.ok(html.includes('function archiveCurrentMonth()'), 'Monthly archive function is missing');
assert.ok(html.includes('function resolveSyncConflict(choice)'), 'Conflict resolution is missing');
assert.ok(html.includes('function createSecureRoomCode()'), 'Cryptographic invitation code generator is missing');


assert.ok(html.includes('state.bills.filter(b => !b.oneTime).map'), 'One-time expenses must not roll into the next month');
assert.ok(html.includes('oneTime: bill.oneTime === true'), 'One-time expense type must be archived');


const moduleCode = moduleScripts[0][1];
function between(start, end) {
  const first = moduleCode.indexOf(start);
  const last = moduleCode.indexOf(end, first);
  assert.ok(first >= 0 && last > first, 'Missing function block: ' + start);
  return moduleCode.slice(first, last);
}
const financialFunctions = between('    function moneyCents(', '    function openSheet(');
const financialContext = createTestContext({});
vm.runInContext(financialFunctions, financialContext);
const totals = vm.runInContext('budgetTotals', financialContext);
const cases = [
  [{type:'personal', incomeCombined:31500, bills:[{amount:32000,paid:true},{amount:4500,paid:false}]}, {totalIncome:31500,totalBills:36500,cashOnHand:-500,projectedLeft:-5000,unpaidBills:4500}],
  [{incomeMode:'split',incomePartner1:0.1,incomePartner2:0.2,bills:[{amount:0.3,paid:true}]}, {totalIncome:0.3,cashOnHand:0,projectedLeft:0}],
  [{incomeMode:'combined',incomeCombined:100,extraIncomes:[{amount:20.15}],bills:[{amount:5.55,paid:true},{amount:4.45}]}, {totalIncome:120.15,totalBills:10,unpaidBills:4.45,cashOnHand:114.6,projectedLeft:110.15}],
  [{incomeMode:'combined',incomeCombined:Infinity,bills:[{amount:-100,paid:true}]}, {totalIncome:0,totalBills:0}],
  [{incomeMode:'split',incomePartner1:1000,incomePartner2:2500,incomeCombined:9999,extraIncomes:[{amount:25.99}],bills:[]}, {totalIncome:3525.99,totalBills:0}],
  [{type:'personal',incomeMode:'split',incomeCombined:200,incomePartner1:9999,bills:[{amount:200,paid:true}]}, {totalIncome:200,cashOnHand:0,projectedLeft:0}]
];
for (const [budget, expected] of cases) {
  const actual = totals(budget);
  for (const [key, value] of Object.entries(expected)) assert.equal(actual[key], value, key);
}

const initialState = {
  id:'test', name:'Test', icon:'x', type:'personal', incomeMode:'combined', monthKey:'2026-11',
  incomePartner1:0,incomePartner2:0,incomeCombined:1000,
  extraIncomes:[{title:'Подарок',amount:123.45,category:'other_income'}],
  bills:[{id:'regular',title:'Интернет',amount:200,category:'other',paid:true},{id:'receipt',title:'АТБ',amount:424.4,category:'food',paid:true,oneTime:true,purchaseDate:'2026-11-30'}],
  history:[]
};
const sandbox = { state:JSON.parse(JSON.stringify(initialState)), nowMonth:'2026-12', commits:0,
  CATEGORIES:[{id:'other'},{id:'food'}], EXTRA_INCOME_CATEGORIES:[{id:'other_income'}],
  confirm:()=>true, showToast:()=>{}, haptic:()=>{}, formatMoney:String, formatMonthTitle:String
};
const ctx = createTestContext(sandbox);
vm.runInContext('function getCurrentMonthKey(){return nowMonth;} function commitStateChange(){commits++;} function createSecureRoomCode(){return "test";} function createDefaultSpace(){return {id:"test",name:"Test",icon:"x",type:"personal",roomCode:"test",monthKey:"2026-12",partner1Name:"A",partner2Name:"B",bills:[]};}\n' +
  financialFunctions + between('    function normalizeCategoryLimits(', '    function renderCategoryLimits(') + between('    function validPurchaseDate(', '    let purchasePhotoDbPromise') +
  between('    function sanitizeSpace(', '    function loadSpacesStore(') +
  between('    function isBudgetMonthKey(', '    function commitStateChange('), ctx);
vm.runInContext('performNewMonthReset({resetExtra:true,resetBase:false})',ctx);
assert.equal(sandbox.state.monthKey,'2026-12');
assert.equal(sandbox.state.bills.length,1);
assert.equal(sandbox.state.bills[0].id,'regular');
assert.equal(sandbox.state.bills[0].paid,false);
assert.equal(sandbox.state.extraIncomes.length,0);
assert.equal(sandbox.state.incomeCombined,1000);
assert.equal(sandbox.state.history[0].totalIncome,1123.45);
assert.equal(sandbox.state.history[0].paidBills,624.4);
assert.equal(sandbox.state.history[0].extraIncomes[0].amount,123.45);
assert.equal(sandbox.state.history[0].bills[1].oneTime,true);
const restored = vm.runInContext('sanitizeSpace(JSON.parse(JSON.stringify(state)))',ctx);
assert.equal(restored.history.length,1);
assert.equal(restored.history[0].extraIncomes[0].amount,123.45);
assert.equal(restored.history[0].bills[1].purchaseDate,'2026-11-30');
vm.runInContext('performNewMonthReset()',ctx);
assert.equal(sandbox.commits,1,'Cannot reset same month');
sandbox.nowMonth='2026-10';
vm.runInContext('performNewMonthReset()',ctx);
assert.equal(sandbox.commits,1,'Cannot roll back to earlier month');
sandbox.state=JSON.parse(JSON.stringify(initialState));
sandbox.state.bills[1].paid=false;
sandbox.nowMonth='2026-12';
sandbox.confirm=()=>false;
vm.runInContext('performNewMonthReset()',ctx);
assert.equal(sandbox.state.monthKey,'2026-11','Cancel must preserve month');
assert.equal(sandbox.state.bills.length,2);
assert.equal(sandbox.state.history.length,0);
assert.equal(sandbox.commits,1);


sandbox.state=JSON.parse(JSON.stringify(initialState));
sandbox.state.monthKey='2026-12';
sandbox.nowMonth='2026-12';
sandbox.confirm=()=>true;
assert.equal(vm.runInContext("nextBudgetMonth('2026-12')",ctx),'2027-01');
assert.equal(vm.runInContext("nextBudgetMonth('2027-01')",ctx),'2027-02');
assert.equal(vm.runInContext("canOpenBudgetMonth('2027-13',state)",ctx),false);
assert.equal(vm.runInContext("canOpenBudgetMonth('2026-12',state)",ctx),false);
const before = vm.runInContext('currentMonthSnapshot()',ctx);
assert.equal(before.paidBills,624.4);
sandbox.state.bills[0].paid=false;
const live = vm.runInContext('currentMonthSnapshot()',ctx);
assert.equal(live.paidBills,424.4);
assert.equal(live.unpaidBills,200);
assert.equal(sandbox.state.history.length,0,'Live snapshot must not write history');
sandbox.confirm=()=>false;
assert.equal(vm.runInContext("performNewMonthReset({targetMonth:'2027-01'})",ctx),false);
assert.equal(sandbox.state.monthKey,'2026-12');
assert.equal(sandbox.state.history.length,0);
sandbox.confirm=()=>true;
assert.equal(vm.runInContext("performNewMonthReset({targetMonth:'2027-01'})",ctx),true);
assert.equal(sandbox.state.monthKey,'2027-01');
assert.equal(sandbox.state.history[0].monthKey,'2026-12');
assert.equal(sandbox.state.history[0].paidBills,424.4);
assert.equal(sandbox.state.bills.length,1);
assert.equal(sandbox.state.bills[0].paid,false);
assert.equal(vm.runInContext("performNewMonthReset({targetMonth:'2026-12'})",ctx),false);
assert.equal(vm.runInContext("performNewMonthReset({targetMonth:'2027-01'})",ctx),false);
assert.equal(sandbox.state.history.length,1);
assert.equal(vm.runInContext("canOpenBudgetMonth('2027-02',{monthKey:'2027-01',history:[{monthKey:'2027-02'}]})",ctx),false);
assert.ok(html.includes('currentMonthSnapshot(), live: true'),'History must include the live month');


const archiveContext = createTestContext({
  state:{id:'test',monthKey:'2027-02',incomeCombined:30900,bills:[{title:'rent',amount:4500,paid:false}],extraIncomes:[],history:[{monthKey:'2026-12',savedAt:1,totalIncome:64500,bills:[]}]},
  commits:0, document:{getElementById:id=>({value:id==='archiveMonthInput'?'2027-01':'1000'})},
  showToast:()=>{}, confirm:()=>true, closeSheet:()=>{}
});
vm.runInContext(financialFunctions + between('    function isBudgetMonthKey(', '    function currentMonthSnapshot(') + between('    function validPurchaseDate(', '    let purchasePhotoDbPromise') + between('    function buildEditedArchive(', '    function renderHistory(') +
  '\nfunction commitStateChange(){commits++;}',archiveContext);
vm.runInContext(`
  readArchiveRows=kind=>kind==='bill'?[{title:'Покупка',amount:120.34,category:'other',paid:true,oneTime:true,purchaseDate:'2026-12-01'}]:[{title:'Подарок',amount:50.01,category:'other_income'}];
  const originalActive = JSON.stringify({...state,history:[]});
  archiveEditorSession={spaceId:'test',activeMonth:'2027-02',monthKey:'2026-12',creating:false,original:JSON.stringify(state.history[0])};
  saveArchiveEditor();
`,archiveContext);
assert.equal(archiveContext.commits,1);
assert.equal(archiveContext.state.history[0].totalIncome,1050.01);
assert.equal(archiveContext.state.history[0].paidBills,120.34);
assert.equal(archiveContext.state.history[0].savedAt,1);
assert.ok(archiveContext.state.history[0].editedAt);
assert.equal(vm.runInContext('JSON.stringify({...state,history:[]}) === originalActive',archiveContext),true);
vm.runInContext("readArchiveRows=()=>[]; archiveEditorSession={spaceId:'test',activeMonth:'2027-02',monthKey:null,creating:true}; saveArchiveEditor()",archiveContext);
assert.equal(archiveContext.commits,2);
assert.equal(archiveContext.state.history[1].monthKey,'2027-01');
assert.equal(vm.runInContext('JSON.stringify({...state,history:[]}) === originalActive',archiveContext),true);
vm.runInContext("archiveEditorSession={spaceId:'test',activeMonth:'2027-02',monthKey:null,creating:true}; saveArchiveEditor()",archiveContext);
assert.equal(archiveContext.commits,2,'Duplicate archive must not overwrite');
vm.runInContext("archiveEditorSession={spaceId:'test',activeMonth:'2027-02',monthKey:'2026-12',creating:false,original:'stale'}; saveArchiveEditor()",archiveContext);
assert.equal(archiveContext.commits,2,'Stale archive draft must not overwrite');
assert.equal(vm.runInContext("canEditArchiveMonth('2027-02',state,true)",archiveContext),false);
assert.equal(vm.runInContext("canEditArchiveMonth('2026-11',{monthKey:'2027-02',history:Array(36).fill({monthKey:'2026-12'})},true)",archiveContext),false);
sandbox.state.history=JSON.parse(JSON.stringify(archiveContext.state.history));
const restoredEdited=vm.runInContext('sanitizeSpace(JSON.parse(JSON.stringify(state)))',ctx);
assert.equal(restoredEdited.history[0].totalIncome,1050.01);
assert.equal(restoredEdited.history[0].bills[0].purchaseDate,'2026-12-01');
assert.ok(restoredEdited.history[0].editedAt);
assert.ok(html.includes('data-edit-archive'));


const decideCloud = runTestContext(between('    function decideCloudSnapshot(', '    function hasMeaningfulBudgetData(') + '\ndecideCloudSnapshot');
const cloudBaseline = {revision:4,remotePayload:'A',localPayload:'L'};
const cloudRemote = {revision:4,payload:'A'};
const cloudNext = {revision:5,payload:'B'};
for (const [args, expected] of [
  [{remote:null,baseline:null,joinOnly:false},'create'],
  [{remote:null,baseline:null,joinOnly:true},'missing'],
  [{remote:null,baseline:cloudBaseline},'missing'],
  [{remote:cloudRemote,baseline:cloudBaseline,localPayload:'L'},'pull'],
  [{remote:cloudRemote,baseline:cloudBaseline,localPayload:'edited',pending:true},'push'],
  [{remote:cloudNext,baseline:cloudBaseline,localPayload:'edited',pending:true},'conflict'],
  [{remote:cloudNext,baseline:cloudBaseline,localPayload:'L'},'pull'],
  [{remote:cloudNext,meaningful:true},'conflict'],
  [{remote:cloudNext,meaningful:false},'pull'],
  [{remote:cloudNext,meaningful:true,equal:true},'ack'],
  [{remote:{revision:3,payload:'A'},baseline:cloudBaseline,localPayload:'L'},'conflict'],
  [{remote:{revision:4,payload:'X'},baseline:cloudBaseline,localPayload:'L'},'conflict'],
  [{remote:cloudRemote,baseline:cloudBaseline,localPayload:'edited'},'push']
]) assert.equal(decideCloud(args),expected);
const fullRoomKey = 'a'.repeat(64);
sandbox.state.roomCode = fullRoomKey;
assert.equal(vm.runInContext('sanitizeSpace(state).roomCode',ctx),fullRoomKey);
assert.ok(html.includes('snapshot.metadata.fromCache'));
assert.ok(html.includes('snapshot.metadata.hasPendingWrites'));
assert.ok(html.includes('spaceCloudSettingsKey'));
assert.ok(html.includes("url.hash = 'pair='"));
assert.ok(rules.includes('request.resource.data.revision == resource.data.revision + 1'));
assert.ok(rules.includes('request.resource.data.serverTime == request.time'));
const copiedRules = html.match(/const rulesText = `([\s\S]*?)`;\s*copyTextFallback\(rulesText/);
assert.ok(copiedRules);
assert.equal(copiedRules[1].trim(), rules.trim(), 'Rules copied in app must match repository rules');


const featureContext = createTestContext({CATEGORIES:[{id:'food'},{id:'other'}],EXTRA_INCOME_CATEGORIES:[{id:'other_income'}]});
vm.runInContext(financialFunctions + between('    function selectExpenses(', '    function renderCategoryBreakdown('), featureContext);
const sampleBills = [{id:'a',title:'АТБ',category:'food',paid:true,oneTime:true,amount:120.5,purchaseDate:'2026-12-01'},{id:'b',title:'Продукты',category:'food',paid:false,amount:90},{id:'c',title:'Такси',category:'other',paid:true,amount:80}];
const sampleBudget = {...initialState,monthKey:'2026-12',extraIncomes:[],bills:sampleBills,categoryLimits:{food:100},goals:[{id:'g',title:'Отпуск',target:10000,saved:2500.55}],history:[{monthKey:'2026-11',totalIncome:200,totalBills:100,paidBills:99.99}]};
featureContext.budget=sampleBudget;
assert.equal(vm.runInContext("selectExpenses(budget.bills,{type:'oneTime',status:'paid',query:'атб'})[0].id",featureContext),'a');
assert.equal(vm.runInContext("selectExpenses(budget.bills,{sort:'amountAsc'})[0].id",featureContext),'c');
assert.equal(vm.runInContext("selectExpenses(budget.bills,{sort:'dateDesc'})[0].id",featureContext),'a');
assert.equal(sampleBills[0].id,'a');
assert.equal(vm.runInContext("categoryLimitStats(budget,'food').left",featureContext),-20.5);
assert.equal(vm.runInContext("categoryLimitStats(budget,'food').planned",featureContext),210.5);
assert.equal(vm.runInContext("monthlyStatistics(budget)[0].balance",featureContext),100.01);
assert.equal(vm.runInContext("monthlyStatistics(budget)[1].balance",featureContext),799.5);
vm.runInContext(between('    function backupDocument(', '    function downloadBudgetBackup('),ctx);
sandbox.backupSource={...sampleBudget,roomCode:'private-room-key'};
assert.equal(vm.runInContext("JSON.stringify(backupDocument([backupSource])).includes('private-room-key')",ctx),false);
const copy=vm.runInContext("buildRestoredBudgets(backupDocument([backupSource]),()=> 'a'.repeat(64))[0]",ctx);
assert.equal(copy.roomCode,'a'.repeat(64));
assert.notEqual(copy.id,sandbox.backupSource.id);
assert.equal(copy.categoryLimits.food,100);
assert.equal(copy.goals[0].saved,2500.55);
assert.equal(copy.bills.length,3);
assert.equal(copy.history.length,1);
assert.equal(vm.runInContext("Boolean(validateBackupDocument({format:'bad'}))",ctx),false);
assert.ok(html.includes('categoryLimits: budget.categoryLimits || {}, goals: budget.goals || []'));


const staticMarkup = html.split(/<script\s+type=["']module["']/i)[0];
const actualIds = [...staticMarkup.matchAll(/\s+id=["']([^"']+)["']/g)].map(x=>x[1]);
assert.equal(new Set(actualIds).size,actualIds.length,'Static HTML IDs must be unique');
const overviewMarkup = staticMarkup.slice(staticMarkup.indexOf('id="tab-overview"'),staticMarkup.indexOf('id="tab-bills"'));
assert.ok(overviewMarkup.indexOf('id="heroBalanceCard"') < overviewMarkup.indexOf('id="incomeSectionTitle"'));
assert.ok(overviewMarkup.indexOf('id="incomeSectionTitle"') < overviewMarkup.indexOf('id="paidProgressLabel"'));
assert.ok(!overviewMarkup.includes('id="savingsGoalList"'));
assert.ok(!overviewMarkup.includes('id="expenseDonut"'));
const statsMarkup = staticMarkup.slice(staticMarkup.indexOf('id="tab-statistics"'),staticMarkup.indexOf('id="tab-goals"'));
assert.ok(statsMarkup.includes('id="expenseDonut"') && statsMarkup.includes('id="monthlyStatistics"') && statsMarkup.includes('id="categoryLimitList"'));
const goalsMarkup = staticMarkup.slice(staticMarkup.indexOf('id="tab-goals"'),staticMarkup.indexOf('id="tab-cloud"'));
assert.ok(goalsMarkup.includes('id="savingsGoalList"'));
const navMarkup = staticMarkup.match(/<nav\b[\s\S]*?<\/nav>/)[0];
assert.deepEqual([...navMarkup.matchAll(/data-tab="([^"]+)"/g)].map(x=>x[1]),['overview','bills','statistics','goals','history']);
assert.ok(html.includes('id="openSettingsTabBtn"'));
assert.ok(html.includes('html[data-theme="dark"] [class*="bg-[#f8f9fd]"]'));
assert.ok(html.includes('html[data-theme="dark"] #splitIncomeInputs input'));


const resizePhoto=runTestContext(between('    function purchasePhotoDimensions(', '    async function preparePurchasePhoto(')+'\npurchasePhotoDimensions');
for(const [width,height] of [[4000,3000],[3000,4000],[200,300],[1000,8000],[1800,1800]]){const dim=resizePhoto(width,height);assert.ok(dim.width*dim.height<=3000000);assert.ok(Math.max(dim.width,dim.height)<=2400);assert.ok(dim.width<=width&&dim.height<=height);}
assert.throws(()=>resizePhoto(0,100));
const decodeInvite=runTestContext(between('    function parseBudgetInvitation(', '    function acceptBudgetInvitation(')+'\nparseBudgetInvitation',{URL,atob:s=>Buffer.from(s,'base64').toString('binary')});
const invitation={space:{name:'Тест',type:'shared',roomCode:'a'.repeat(64)},config:{projectId:'test',apiKey:'example',unexpected:'omit'}};
const encodedInvite=encodeURIComponent(Buffer.from(JSON.stringify(invitation),'utf8').toString('base64'));
for(const url of ['http://localhost:8000/#pair='+encodedInvite,'https://example.com/app/?pair='+encodedInvite]){
  const parsed=decodeInvite(url);
  assert.equal(parsed.space.name,'Тест');
  assert.equal(parsed.space.roomCode,'a'.repeat(64));
  assert.equal(parsed.config.projectId,'test');
  assert.equal(parsed.config.unexpected,undefined);
}
assert.throws(()=>decodeInvite('https://example.com/'));
assert.ok(!html.includes('capture="environment"'));
assert.ok(html.includes("indexedDB.open('family-budget-purchase-photos-v1',1)"));
assert.ok(html.includes('joinBudgetLinkBtn'));


const cloudCreate=runTestContext(between('    function reusableCloudProjects(', '    function refreshNewBudgetCloudOptions(')+'\n({reusableCloudProjects,newBudgetCloudSettings})');
const reusableConfig={projectId:'test-project',apiKey:'example'};
const reusableSettings={a:{config:reusableConfig,secret:'old',joinOnly:false},b:{config:reusableConfig,secret:'other',joinOnly:false},c:{config:{projectId:'pending',apiKey:'example'},joinOnly:true}};
const reusableProjects=cloudCreate.reusableCloudProjects([{id:'a'},{id:'b'},{id:'c'},{id:'d'}],id=>reusableSettings[id]);
assert.equal(reusableProjects.size,1);
const createdCloud=cloudCreate.newBudgetCloudSettings('f'.repeat(64),reusableProjects.get('test-project'));
assert.equal(createdCloud.secret,'f'.repeat(64));
assert.equal(createdCloud.joinOnly,false);
assert.equal(createdCloud.config.projectId,'test-project');
assert.notEqual(createdCloud.config,reusableConfig);
assert.equal(cloudCreate.newBudgetCloudSettings('bad',reusableConfig),null);
assert.equal(cloudCreate.newBudgetCloudSettings('f'.repeat(64),null),null);
assert.ok(html.includes('if(newSettings)saveCloudSettings(newSettings,newSpace.id)'));
assert.ok(html.includes('Дождитесь первой успешной синхронизации'));


const compactInvite=runTestContext(between('    function encodeBudgetInvitation(', '    function acceptBudgetInvitation(')+'\n({encodeBudgetInvitation,parseBudgetInvitation})',{URL,atob:s=>Buffer.from(s,'base64').toString('binary'),btoa:s=>Buffer.from(s,'binary').toString('base64')});
const compactConfig={projectId:'test-example',apiKey:'AIza'+'x'.repeat(35),appId:'1:123456789012:web:'+'f'.repeat(22),authDomain:'test-example.firebaseapp.com',storageBucket:'test-example.firebasestorage.app',messagingSenderId:'123456789012',measurementId:'G-EXAMPLE'};
const compactSpace={roomCode:'0123456789abcdef'.repeat(4),name:'Тестовый семейный бюджет',icon:'👥',type:'shared'};
const compactPrefix='https://example.com/Family-Budget-Test/#pair=';
const compactLink=compactPrefix+compactInvite.encodeBudgetInvitation(compactSpace,compactConfig);
const oldCompactLink=compactPrefix+encodeURIComponent(Buffer.from(JSON.stringify({version:2,space:compactSpace,config:compactConfig}),'utf8').toString('base64'));
const compactParsed=compactInvite.parseBudgetInvitation(compactLink);
assert.equal(compactParsed.space.roomCode,compactSpace.roomCode);
for(const key of ['projectId','apiKey','appId','authDomain']) assert.equal(compactParsed.config[key],compactConfig[key]);
assert.ok(compactLink.length<oldCompactLink.length*0.55);
assert.equal(compactInvite.parseBudgetInvitation(oldCompactLink).space.name,compactSpace.name);
const personalCompact=compactInvite.parseBudgetInvitation(compactPrefix+compactInvite.encodeBudgetInvitation({...compactSpace,type:'personal'},{...compactConfig,authDomain:'auth.example.com'}));
assert.equal(personalCompact.space.type,'personal');
assert.equal(personalCompact.config.authDomain,'auth.example.com');
const upperCompact={...compactSpace,roomCode:compactSpace.roomCode.toUpperCase()};
assert.equal(compactInvite.parseBudgetInvitation(compactPrefix+compactInvite.encodeBudgetInvitation(upperCompact,compactConfig)).space.roomCode,upperCompact.roomCode);
assert.throws(()=>compactInvite.parseBudgetInvitation(compactPrefix+'3.short.test.key'));
assert.ok(!compactLink.includes(encodeURIComponent(compactSpace.name)));


const concurrentMerge=runTestContext(between('    function equalSyncValue(', '    function sameFinancialState(')+'\nmergeConcurrentBudget');
const concurrentBase={id:'local',roomCode:'secret',monthKey:'2026-12',incomePartner1:1000,incomePartner2:500,bills:[{id:'rent',title:'Аренда',amount:300,paid:false}],extraIncomes:[],history:[],goals:[],categoryLimits:{}};
const concurrentLocal={...concurrentBase,bills:[{...concurrentBase.bills[0],paid:true}],incomePartner1:1200,categoryLimits:{food:500}};
const concurrentRemote={...concurrentBase,id:'remote',bills:[{...concurrentBase.bills[0],amount:350},{id:'food',title:'Продукты',amount:50,paid:true}],incomePartner2:700,categoryLimits:{transport:100}};
const mergedConcurrent=concurrentMerge(concurrentBase,concurrentLocal,concurrentRemote);
assert.equal(mergedConcurrent.id,'local');
assert.equal(mergedConcurrent.bills.length,2);
assert.equal(mergedConcurrent.bills[0].paid,true);
assert.equal(mergedConcurrent.bills[0].amount,350);
assert.equal(mergedConcurrent.incomePartner1,1200);
assert.equal(mergedConcurrent.incomePartner2,700);
assert.equal(mergedConcurrent.categoryLimits.food,500);
assert.equal(mergedConcurrent.categoryLimits.transport,100);
assert.equal(concurrentMerge(concurrentBase,{...concurrentBase,incomePartner1:1100},{...concurrentBase,incomePartner1:1200}),null);
assert.equal(concurrentMerge(concurrentBase,concurrentLocal,{...concurrentBase,monthKey:'2027-01'}),null);
assert.equal(concurrentMerge(concurrentBase,{...concurrentBase,bills:[]},concurrentRemote),null);
assert.equal(concurrentBase.bills[0].paid,false);
assert.ok(html.includes('setInterval(refreshCloudFromServer,8000)'));
assert.ok(html.includes("window.addEventListener('focus',refreshCloudFromServer)"));
assert.ok(html.includes('clearInterval(cloudRefreshTimer)'));


const legacyCopy=runTestContext(between('    function buildLegacyBudgetCopy(', '    function downloadBudgetBackup(')+'\nbuildLegacyBudgetCopy',{sanitizeSpace:raw=>raw});
const legacyOriginal={id:'old',name:'Семья',roomCode:'old-secret',bills:[{title:'Тест',amount:42}],incomeCombined:500};
const legacyRestored=legacyCopy(legacyOriginal,()=> 'a'.repeat(64));
assert.notEqual(legacyRestored.id,legacyOriginal.id);
assert.equal(legacyRestored.roomCode,'a'.repeat(64));
assert.equal(legacyRestored.bills[0].amount,42);
assert.equal(legacyRestored.incomeCombined,500);
assert.equal(legacyOriginal.roomCode,'old-secret');
assert.throws(()=>legacyCopy({},()=> 'a'.repeat(64)));
assert.ok(!html.includes('getCleanHtmlForExport'));
assert.ok(!html.includes('document.documentElement.cloneNode(true)'));
assert.ok(html.includes('id="devPanelContent" class="hidden'));


const currencyTools=runTestContext(financialFunctions+'\n({normalizeCurrency,formatBudgetMoney,canChangeBudgetCurrency,currencySymbols,budgetTotals})');
assert.equal(Object.keys(currencyTools.currencySymbols()).length,16);
assert.equal(currencyTools.normalizeCurrency(undefined),'UAH');
assert.equal(currencyTools.normalizeCurrency('eur'),'EUR');
assert.equal(currencyTools.normalizeCurrency('__proto__'),'UAH');
for(const [code,symbol] of Object.entries(currencyTools.currencySymbols())){
  assert.ok(currencyTools.formatBudgetMoney(-123.45,code).endsWith(' '+symbol));
  assert.equal(currencyTools.budgetTotals({type:'personal',currency:code,incomeCombined:100.25,bills:[{amount:30.15,paid:true}]}).cashOnHand,70.1);
}
assert.equal(currencyTools.canChangeBudgetCurrency({},null),true);
assert.equal(currencyTools.canChangeBudgetCurrency({incomeCombined:100},null),true);
assert.equal(currencyTools.canChangeBudgetCurrency({bills:[{amount:10}]},null),true);
assert.equal(currencyTools.canChangeBudgetCurrency({history:[{}]},null),true);
assert.equal(currencyTools.canChangeBudgetCurrency({goals:[{}]},null),true);
assert.equal(currencyTools.canChangeBudgetCurrency({},{}),true);
assert.equal(currencyTools.canChangeBudgetCurrency(null,null),false);
sandbox.currencySource={...sampleBudget,currency:'EUR'};
const currencyRestored=vm.runInContext("buildRestoredBudgets(backupDocument([currencySource]),()=> 'c'.repeat(64))[0]",ctx);
assert.equal(currencyRestored.currency,'EUR');
assert.equal(vm.runInContext("sanitizeSpace({...currencySource,currency:undefined}).currency",ctx),'UAH');
assert.equal(vm.runInContext("sanitizeSpace({...currencySource,currency:'PLN'}).currency",ctx),'PLN');
assert.equal(concurrentMerge({...concurrentBase,currency:'EUR'},{...concurrentLocal,currency:'USD'},{...concurrentRemote,currency:'EUR'}),null);
assert.ok(html.includes("currency:normalizeCurrency(budget.currency)"));
assert.ok(html.includes("uiText('Сумма'), uiText('Валюта')"));
assert.ok(html.includes("currency=normalizeCurrency(document.getElementById('newSpaceCurrency').value)"));
assert.ok(html.includes("newSpace.currency=currency"));


const goalTools=runTestContext(financialFunctions+'\n({goalSavedAmount,goalTrackedCents,preserveExpiredGoalSavings,expenseCategories,normalizeExpenseCategory,budgetTotals})',{CATEGORIES:[{id:'other',label:'Другое',icon:'x'}]});
const linkedGoal={id:'goal_1',title:'Ноутбук',target:2000,saved:100};
const linkedPaid={id:'p',category:'saving:goal_1',amount:300,paid:true,oneTime:true};
const linkedUnpaid={id:'u',category:'saving:goal_1',amount:50,paid:false,oneTime:true};
const linkedBudget={type:'personal',monthKey:'2026-12',incomeCombined:1000,goals:[linkedGoal],bills:[linkedPaid,linkedUnpaid],extraIncomes:[],history:[{monthKey:'2026-11',bills:[{...linkedPaid,amount:200}]}]};
assert.equal(goalTools.goalSavedAmount(linkedBudget,linkedGoal),600);
assert.equal(goalTools.budgetTotals(linkedBudget).cashOnHand,700);
assert.equal(goalTools.budgetTotals(linkedBudget).projectedLeft,650);
assert.equal(goalTools.goalSavedAmount({...linkedBudget,bills:[{...linkedPaid,paid:false},linkedUnpaid]},linkedGoal),300);
assert.equal(goalTools.goalSavedAmount({...linkedBudget,bills:[{...linkedPaid,amount:400}]},linkedGoal),700);
assert.equal(goalTools.goalSavedAmount({...linkedBudget,bills:[]},linkedGoal),300);
const movedGoalBudget={...linkedBudget,monthKey:'2027-01',bills:[],history:[...linkedBudget.history,{monthKey:'2026-12',bills:linkedBudget.bills}]};
assert.equal(goalTools.goalSavedAmount(movedGoalBudget,linkedGoal),600);
const carriedGoal=goalTools.preserveExpiredGoalSavings([linkedGoal],[linkedBudget.history[0]])[0];
assert.equal(goalTools.goalSavedAmount({...linkedBudget,history:[]},carriedGoal),600);
assert.equal(goalTools.expenseCategories(linkedBudget).find(c=>c.id==='saving:goal_1').label,'Ноутбук');
assert.equal(goalTools.normalizeExpenseCategory('saving:goal_1'),'saving:goal_1');
assert.equal(goalTools.normalizeExpenseCategory('invalid'),'other');
assert.equal(goalTools.budgetTotals({type:'personal',incomeCombined:0,bills:[],extraIncomes:[{category:'salary',amount:5000},{category:'salary',amount:10000}]}).totalIncome,15000);
assert.ok(!html.includes('id="addSalaryIncomeBtn"'));
assert.ok(html.includes('id="openAddExtraIncomeBtn"'));
assert.ok(html.includes("id: 'salary', label: 'Зарплата / аванс'"));
assert.ok(html.includes("state.extraIncomes=state.extraIncomes.filter(item=>item.category!=='salary')"));
sandbox.goalBackupSource={...sampleBudget,goals:[linkedGoal],bills:[linkedPaid],history:[{monthKey:'2026-11',bills:[linkedPaid]}]};
const goalRestored=vm.runInContext("buildRestoredBudgets(backupDocument([goalBackupSource]),()=> 'd'.repeat(64))[0]",ctx);
assert.equal(goalRestored.bills[0].category,'saving:goal_1');
assert.equal(goalRestored.history[0].bills[0].category,'saving:goal_1');
assert.equal(goalRestored.goals[0].id,'goal_1');


const scopes=runTestContext(between('    function scopedBudgetKey(', '    function budgetStorageKey(')+'\nscopedBudgetKey');
assert.equal(scopes('budgets'),'budgets');
assert.notEqual(scopes('budgets',{uid:'userA',projectId:'test'}),scopes('budgets',{uid:'userB',projectId:'test'}));
assert.notEqual(scopes('budgets',{uid:'userA',projectId:'test'}),scopes('budgets',{uid:'userA',projectId:'prod'}));
const accountConfigNormalizer=runTestContext(between('    function normalizeAccountConfig(', '    function readAccountConfig(')+'\nnormalizeAccountConfig',{ACCOUNT_PROJECT_ID:'test-21c3d'});
assert.equal(accountConfigNormalizer({projectId:'another',apiKey:'key'}),null);
assert.equal(accountConfigNormalizer({projectId:'test-21c3d',apiKey:'key',authDomain:'untrusted.example'}).authDomain,'test-21c3d.firebaseapp.com');
const ownerContext={accountWorkspace:{uid:'owner',projectId:'test-21c3d'},accountUser:{uid:'owner'},accountClient:{config:{projectId:'test-21c3d'},auth:{currentUser:{uid:'owner'}}}};
const ownerVM=createTestContext(ownerContext);
vm.runInContext(between('    function accountIdentityMatches(', '    function renderGoogleAccount('),ownerVM);
assert.equal(vm.runInContext('accountIdentityMatches()',ownerVM),true);
assert.equal(vm.runInContext("privateCloudSettings('a'.repeat(64)).kind",ownerVM),'account');
ownerContext.accountClient.auth.currentUser={uid:'other'};
assert.equal(vm.runInContext('accountIdentityMatches()',ownerVM),false);
assert.throws(()=>vm.runInContext("privateCloudSettings('a'.repeat(64))",ownerVM));
assert.ok(rules.includes('match /users/{uid}/personalBudgets/{budgetId}'));
assert.ok(rules.includes('request.auth.uid == uid'));
assert.ok(rules.includes("request.auth.token.firebase.sign_in_provider == 'google.com'"));
assert.ok(rules.includes('allow get, list: if isOwner()'));
assert.ok(html.includes("dbSdk.doc(db,'users',settings.uid,'personalBudgets',roomId)"));
assert.ok(html.includes("accountWorkspace||shareSettings?.kind==='account'"));
assert.ok(html.includes("if(accountWorkspace&&!privateMode)"));
assert.ok(html.includes("signInWithPopup(accountClient.auth,provider)"));
assert.ok(html.includes("accountWorkspace=null;\n      rememberWorkspaceMode('device');\n      spacesStore=loadSpacesStore()"));
assert.ok(html.includes("getDocsFromServer(api.collection(accountClient.db,'users',uid,'personalBudgets'))"));
assert.ok(html.includes("localStorage.getItem(budgetStorageKey(SPACES_STORE_KEY))"));


const builtInAccountConfig=runTestContext(between('    const ACCOUNT_PROJECT_ID=', '    let accountInitFailed=')+between('    function normalizeAccountConfig(', '    function accountIdentityMatches(')+'\nreadAccountConfig()');
assert.equal(builtInAccountConfig.projectId,'test-21c3d');
assert.equal(builtInAccountConfig.authDomain,'test-21c3d.firebaseapp.com');
assert.ok(builtInAccountConfig.apiKey.startsWith('AIza'));
assert.ok(builtInAccountConfig.appId.startsWith('1:'));
assert.ok(!html.includes('id="accountConfigInput"'));
assert.ok(!html.includes('id="accountSetupPanel"'));
assert.ok(html.includes('id="retryGoogleSetupBtn"'));
assert.ok(html.includes('accountBusy||!accountClient'));
assert.ok(!html.includes('getAnalytics('));


const fullCategories=runTestContext(between('    const CATEGORIES =', '    const EXTRA_INCOME_CATEGORIES')+'\nCATEGORIES');
assert.equal(fullCategories.length,25);
assert.equal(new Set(fullCategories.map(c=>c.id)).size,25);
assert.equal(fullCategories.at(-1).id,'other');
const addedCategoryIds=["clothing","furniture","appliances","household","beauty","repair","education","pets","gifts","travel","children","sports","tobacco","alcohol","gambling","other_habits","unexpected"];
const expandedCategoryVM=createTestContext({CATEGORIES:fullCategories});
vm.runInContext(financialFunctions+between('    function normalizeCategoryLimits(', '    function renderCategoryLimits('),expandedCategoryVM);
for(const id of addedCategoryIds){
  assert.equal(vm.runInContext('normalizeExpenseCategory('+JSON.stringify(id)+')',expandedCategoryVM),id);
  assert.equal(vm.runInContext('normalizeCategoryLimits({'+JSON.stringify(id)+':150})['+JSON.stringify(id)+']',expandedCategoryVM),150);
  assert.equal(vm.runInContext('categoryLimitStats({bills:[{category:'+JSON.stringify(id)+',amount:35,paid:true}],categoryLimits:{'+JSON.stringify(id)+':150}},'+JSON.stringify(id)+').left',expandedCategoryVM),115);
}
assert.equal(vm.runInContext("normalizeExpenseCategory('saving:goal_1')",expandedCategoryVM),'saving:goal_1');

assert.ok(!fullCategories.some(c=>c.id==='vaping'));
assert.equal(vm.runInContext("normalizeExpenseCategory('vaping')",expandedCategoryVM),'other_habits');
assert.equal(vm.runInContext("normalizeCategoryLimits({vaping:50,other_habits:100}).other_habits",expandedCategoryVM),150);
assert.equal(vm.runInContext("normalizeCategoryLimits({vaping:50}).other_habits",expandedCategoryVM),50);
assert.ok(!html.includes('Вейпы и расходники'));
console.log('App validation passed');

// Currency changes use an explicit three-choice dialog and a pure, atomic conversion.
{
  const convert=runTestContext(financialFunctions+'\nconvertBudgetCurrency');
  const original={id:'a',currency:'UAH',incomePartner1:100,incomePartner2:50,incomeCombined:150,bills:[{id:'b',amount:25,paid:true}],extraIncomes:[{id:'i',amount:20}],categoryLimits:{food:90},goals:[{id:'g',target:500,saved:100,externalContributions:[{id:'e',amount:25,source:'Подарок',createdAt:1}]}],history:[{monthKey:'2026-11',baseIncome:80,extraIncome:20,totalIncome:100,totalBills:25,paidBills:25,unpaidBills:0,bills:[{amount:25,paid:true}],extraIncomes:[{amount:20}]},{monthKey:'2026-10',totalIncome:50,totalBills:20,paidBills:10,unpaidBills:10,bills:[]}]};
  const snapshot=JSON.stringify(original),converted=convert(original,'EUR',0.02);
  assert.equal(JSON.stringify(original),snapshot);
  assert.equal(converted.currency,'EUR');assert.equal(converted.incomeCombined,3);assert.equal(converted.incomePartner1,2);assert.equal(converted.incomePartner2,1);assert.equal(converted.bills[0].amount,0.5);assert.equal(converted.extraIncomes[0].amount,0.4);assert.equal(converted.categoryLimits.food,1.8);assert.equal(converted.goals[0].target,10);assert.equal(converted.goals[0].saved,2);assert.equal(converted.goals[0].externalContributions[0].amount,0.5);assert.equal(converted.goals[0].externalContributions[0].source,'Подарок');
  assert.equal(converted.history[0].totalIncome,2);assert.equal(converted.history[0].baseIncome,1.6);assert.equal(converted.history[0].extraIncome,0.4);assert.equal(converted.history[0].bills[0].amount,0.5);assert.equal(converted.history[1].totalIncome,1);assert.equal(converted.history[1].unpaidBills,0.2);
  assert.throws(()=>convert(original,'EUR',0));assert.throws(()=>convert(original,'EUR',1e12));assert.throws(()=>convert(original,'EUR',1e-12));
  assert.ok(html.includes('id="currencyConvertBtn"'));assert.ok(html.includes('id="currencyRelabelBtn"'));assert.ok(html.includes('id="currencyCancelBtn"'));assert.ok(html.includes('isCurrentCurrencyChange(session)'));
  const quote=runTestContext(between('    function parseCurrencyQuote(', '    async function loadCurrencyQuote(')+'\nparseCurrencyQuote');
  const now=1700000000000, data={result:'success',base_code:'USD',time_last_update_unix:now/1000,rates:{UAH:40,EUR:0.8}};
  assert.equal(quote(data,'UAH','EUR',now).rate,0.02);assert.throws(()=>quote(data,'UAH','EUR',now+4*86400000));assert.throws(()=>quote(data,'UAH','MDL',now));
}
// External contributions are independent from monthly income and expenses, and survive sanitization.
{
  const goal={...linkedGoal,externalContributions:[{id:'external_1',amount:125.5,source:'Подарок',createdAt:1}]};
  const budget={...linkedBudget,goals:[goal]};
  assert.equal(goalTools.goalSavedAmount(budget,goal),725.5);
  assert.equal(goalTools.budgetTotals(budget).cashOnHand,goalTools.budgetTotals(linkedBudget).cashOnHand);
  assert.equal(goalTools.budgetTotals(budget).totalIncome,goalTools.budgetTotals(linkedBudget).totalIncome);
  sandbox.externalGoalBudget={...sampleBudget,goals:[goal]};
  const normalized=vm.runInContext("sanitizeSpace(externalGoalBudget).goals[0]",ctx);
  assert.equal(normalized.externalContributions[0].amount,125.5);
  assert.equal(normalized.externalContributions[0].source,'Подарок');
  const backed=vm.runInContext("buildRestoredBudgets(backupDocument([externalGoalBudget]),()=> 'c'.repeat(64))[0]",ctx);
  assert.equal(backed.goals[0].externalContributions[0].amount,125.5);
  assert.equal(goalTools.goalSavedAmount({...budget,bills:[],history:[]},goal),225.5);
}

// Public welcome link is independent of the active budget and strips invitation data.
const welcomeUtils=runTestContext(between('    function publicAppUrl(', '    function renderWelcomeActions(')+'\n({publicAppUrl,shouldOpenWelcome})',{URL});
assert.equal(welcomeUtils.publicAppUrl('https://example.com/Family-Budget-Test/?pair=SECRET#pair=PRIVATE'),'https://example.com/Family-Budget-Test/#welcome');
assert.equal(welcomeUtils.shouldOpenWelcome('https://example.com/app/',false,false),true);
assert.equal(welcomeUtils.shouldOpenWelcome('https://example.com/app/',true,false),false);
assert.equal(welcomeUtils.shouldOpenWelcome('https://example.com/app/#welcome',true,false),true);
assert.equal(welcomeUtils.shouldOpenWelcome('https://example.com/app/#cloud',false,true),false);
assert.ok(html.includes('temporaryWelcomeBudgets.add(initial)'));
assert.ok(html.includes('if(temporaryWelcomeBudgets.has(state))return;'));
assert.ok(html.includes('id="sharePublicAppBtn"'));
assert.ok(html.includes('data-landing="true"'));

// Photo links survive financial sanitization, archive snapshots and currency conversion.
{
  const ref='a'.repeat(48),photoBudget={...sampleBudget,bills:[{...sampleBills[0],photoRef:ref}],history:[{monthKey:'2026-11',totalIncome:100,totalBills:10,paidBills:10,bills:[{title:'Old',amount:10,paid:true,photoRef:ref}]}]};
  sandbox.photoBudget=photoBudget;
  const normalized=vm.runInContext("sanitizeSpace(photoBudget)",ctx);
  assert.equal(normalized.bills[0].photoRef,ref);assert.equal(normalized.history[0].bills[0].photoRef,ref);
  const helpers=runTestContext(financialFunctions+'\n({purchasePhotoFields,convertBudgetCurrency})');
  assert.equal(helpers.purchasePhotoFields({photoRef:ref}).photoRef,ref);
  assert.equal(helpers.purchasePhotoFields({photoRef:'javascript:bad'}).photoRef,undefined);
  assert.equal(helpers.convertBudgetCurrency(photoBudget,'EUR',.5).bills[0].photoRef,ref);
  assert.ok(html.includes("...purchasePhotoFields(bill)"));
  assert.ok(html.includes("data-history-photo"));
  assert.ok(!html.includes('tesseract.min.js'));
  assert.ok(html.includes("await purchasePhotoOperation(session.scope,item.ref,'put',item.blob)"));
}

// The floating add-expense button fades only near the end of scrollable pages.
const fabOpacity=runTestContext(between('    function expenseFabOpacity(', '    let expenseFabFrame=')+'\nexpenseFabOpacity');
assert.equal(fabOpacity(0,1800,800),1);
assert.equal(fabOpacity(600,1800,800),1);
assert.equal(fabOpacity(940,1800,800),.61);
assert.equal(fabOpacity(1000,1800,800),.22);
assert.equal(fabOpacity(1005,1800,800),.22);
assert.equal(fabOpacity(0,800,800),1);
assert.equal(fabOpacity(20,820,800),1);
assert.ok(html.includes('body[data-landing="false"][data-fab-tab="true"] > main'));
assert.ok(html.includes('padding-bottom: 80px'));
assert.ok(html.includes("window.addEventListener('scroll',queueExpenseFabUpdate,{passive:true})"));

// Manual save uses the same revision-checked transaction, not an unconditional overwrite.
assert.ok(html.includes('id="manualSaveBtn"'));
assert.ok(html.includes("await flushCloudPush('ручное сохранение')"));
assert.ok(html.includes('const checked=await refreshCloudFromServer()'));
assert.ok(html.includes('if(session.writePromise)return session.writePromise'));
assert.ok(html.includes('if(session.refreshPromise)return session.refreshPromise'));
assert.ok(html.includes("throw new Error('SYNC_CONFLICT')"));
assert.ok(html.includes('pendingLocalSync||cloudConnectionState!==\'connected\'||!session.baseline'));
const restoreMode=runTestContext(between('    function shouldRestoreAccountMode(', '    function renderGoogleAccount(')+'\nshouldRestoreAccountMode');
assert.equal(restoreMode('account',true,true),true);
assert.equal(restoreMode('device',false,true),false);
assert.equal(restoreMode('',true,true),true);
assert.equal(restoreMode('',false,true),true);
assert.equal(restoreMode('account',false,false),false);

// Cloud photo references and binary bounds.
{
  const refs=runTestContext(financialFunctions+'\npurchasePhotoRefs');
  const a='a'.repeat(48),b='b'.repeat(48);
  assert.deepEqual(Array.from(refs({bills:[{photoRef:a},{photoRef:'bad'}],history:[{bills:[{photoRef:b},{photoRef:a}]}]})),[a,b]);
  const valid=runTestContext(between('    function validCloudPhotoBytes(', '    function cloudPhotoBlob(')+'\nvalidCloudPhotoBytes',{Uint8Array});
  assert.equal(valid(new Uint8Array([255,216,255,0,255,217])),true);
  assert.equal(valid(new Uint8Array([0,0,0,255,217])),false);
  assert.equal(valid(new Uint8Array(300001)),false);
  assert.ok(rules.includes('match /couple_budgets/{roomId}/purchasePhotos/{photoId}'));
  assert.ok(rules.includes('match /users/{uid}/personalBudgets/{budgetId}/purchasePhotos/{photoId}'));
  assert.ok(rules.includes('request.resource.data.image.size() <= 300000'));
  assert.ok(rules.includes('allow list, update, delete: if false;'));
  assert.ok(html.includes("session.api.doc(session.ref,'purchasePhotos',ref)"));
  assert.ok(html.includes("await syncBudgetPhotos(true)"));
  assert.ok(html.includes("api.Bytes.fromUint8Array(bytes)"));
}

// Multiple photos preserve legacy references and survive archive, backup and conversion.
{
  const a='a'.repeat(48),b='b'.repeat(48),c='c'.repeat(48);
  const helpers=runTestContext(financialFunctions+'\n({billPhotoRefs,purchasePhotoRefs,purchasePhotoFields,convertBudgetCurrency})');
  assert.deepEqual(Array.from(helpers.billPhotoRefs({photoRef:a})),[a]);
  assert.deepEqual(Array.from(helpers.billPhotoRefs({photoRef:a,photoRefs:[a,b,b,'bad',c]})),[a,b,c]);
  const fields=helpers.purchasePhotoFields({photoRefs:[a,b,c]});
  assert.equal(fields.photoRef,a);assert.deepEqual(Array.from(fields.photoRefs),[a,b,c]);
  assert.equal(helpers.purchasePhotoFields({photoRefs:[b]}).photoRef,b);
  assert.equal(helpers.billPhotoRefs({photoRefs:Array.from({length:12},(_,i)=>i.toString(16).repeat(48))}).length,10);
  const budget={...sampleBudget,bills:[{...sampleBills[0],...fields}],history:[{monthKey:'2026-11',totalIncome:100,totalBills:10,paidBills:10,bills:[{title:'Old',amount:10,paid:true,...fields}]}]};
  sandbox.multiPhotoBudget=budget;
  const normalized=vm.runInContext("sanitizeSpace(multiPhotoBudget)",ctx);
  assert.deepEqual(Array.from(normalized.bills[0].photoRefs),[a,b,c]);
  assert.deepEqual(Array.from(normalized.history[0].bills[0].photoRefs),[a,b,c]);
  const restored=vm.runInContext("buildRestoredBudgets(backupDocument([multiPhotoBudget]),()=> 'c'.repeat(64))[0]",ctx);
  assert.deepEqual(Array.from(restored.bills[0].photoRefs),[a,b,c]);
  assert.deepEqual(Array.from(helpers.convertBudgetCurrency(budget,'EUR',.5).bills[0].photoRefs),[a,b,c]);
  assert.deepEqual(Array.from(helpers.purchasePhotoRefs(budget)),[a,b,c]);
  assert.ok(html.includes('accept="image/*" multiple hidden'));
  assert.ok(html.includes('session.items=session.items.filter(item=>item.ref!==ref)'));
  assert.ok(html.includes("const {photoRef,photoRefs,...rest}=b"));
  assert.ok(html.includes("viewSavedPurchasePhotos(photo.dataset.historyPhoto.split(','))"));
  assert.ok(html.includes('const photoKeys=[\'photoRef\',\'photoRefs\']'));
}

// Camera-return draft is scoped to the authenticated workspace, budget, month and currency.
{
  const check=runTestContext(between('    function expenseDraftStorageKey(', '    function readExpenseDraft(')+'\n({expenseDraftStorageKey,validExpenseDraft})',{validPurchasePhotoRef:v=>typeof v==='string'&&/^[a-f0-9]{48}$/.test(v)?v:''});
  const draft={scope:'private:owner:budget',month:'2026-12',currency:'UAH',billId:'',newId:'bill_123_abcd',fields:{expenseTitleInput:'Чек',expenseAmountInput:'120'},items:[{ref:'a'.repeat(48),isNew:true},{ref:'b'.repeat(48),isNew:true}]};
  assert.equal(check.validExpenseDraft(draft,draft.scope,draft.month,draft.currency),true);
  assert.equal(check.validExpenseDraft(draft,'private:other:budget',draft.month,draft.currency),false);
  assert.equal(check.validExpenseDraft(draft,draft.scope,'2027-01',draft.currency),false);
  assert.equal(check.validExpenseDraft(draft,draft.scope,draft.month,'EUR'),false);
  assert.equal(check.validExpenseDraft({...draft,items:[draft.items[0],draft.items[0]]},draft.scope,draft.month,draft.currency),false);
  assert.notEqual(check.expenseDraftStorageKey(draft.scope,draft.month),check.expenseDraftStorageKey('other',draft.month));
  assert.ok(html.includes("navigator.mediaDevices.getUserMedia"));
  assert.ok(html.includes('writeStoredExpenseDraft(key,draft,localStorage,sessionStorage)'));
  assert.ok(html.includes("await purchasePhotoOperation(session.scope,item.ref,'put',blob)"));
  assert.ok(html.includes('id:editId||session.newId'));
  assert.ok(html.includes('clearExpenseDraft(session);closePurchaseCamera()'));
  assert.ok(html.includes('showBudgetWorkspace();restoreExpenseDraft();'));
}

// Draft survives loss of sessionStorage and does not cross workspace boundaries.
{
  const helper=runTestContext(between('    function expenseDraftStorageKey(', '    function readExpenseDraft(')+'\n({expenseDraftStorageKey,loadStoredExpenseDraft,writeStoredExpenseDraft,removeStoredExpenseDraft})',{validPurchasePhotoRef:v=>typeof v==='string'&&/^[a-f0-9]{48}$/.test(v)?v:''});
  const storage=()=>{const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};};
  const disk=storage(),oldTab=storage(),newTab=storage(),scope='private:owner:budget',month='2026-12',currency='UAH';
  const draft={scope,month,currency,billId:'',newId:'bill_123_abcd',fields:{expenseTitleInput:'Чек',expenseAmountInput:'120'},items:[{ref:'a'.repeat(48),isNew:true}]};
  const key=helper.expenseDraftStorageKey(scope,month);
  assert.equal(helper.writeStoredExpenseDraft(key,draft,disk,oldTab),true);
  assert.equal(helper.loadStoredExpenseDraft(key,scope,month,currency,disk,newTab).fields.expenseTitleInput,'Чек');
  assert.equal(helper.loadStoredExpenseDraft(key,scope,month,currency,disk,newTab).items[0].ref,'a'.repeat(48));
  assert.equal(helper.loadStoredExpenseDraft(key,'different',month,currency,disk,newTab),null);
  helper.removeStoredExpenseDraft(key,'bill_other',disk,newTab);
  assert.ok(disk.getItem(key));
  helper.removeStoredExpenseDraft(key,draft.newId,disk,newTab);
  assert.equal(helper.loadStoredExpenseDraft(key,scope,month,currency,disk,newTab),null);
  oldTab.setItem(key,JSON.stringify(draft));
  assert.equal(helper.loadStoredExpenseDraft(key,scope,month,currency,disk,oldTab).newId,draft.newId);
  assert.equal(helper.writeStoredExpenseDraft(key,draft,{setItem:()=>{throw Error('quota');}},oldTab),false);
  assert.ok(oldTab.getItem(key));
  assert.ok(!html.includes('openNativePurchaseCamera'));
  assert.ok(!html.includes('id="expensePhotoCameraInput"'));
  assert.ok(html.includes('id="keepExpenseDraftBtn"'));
}

// Apple Pay parser and conservative auto-import policy.
{
  const helpers=runTestContext(between('    function parseApplePayAmount(', '    async function applePayBillId(')+'\n({parseApplePayAmount,parseApplePayRaw,applePayCategory,applePayCanAuto})',{normalizeMoney:n=>Math.round(n*100)/100,validPurchaseDate:x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)?x:''});
  assert.equal(helpers.parseApplePayAmount('1 250,50 Kč','CZK'),1250.5);
  assert.equal(helpers.parseApplePayAmount('249,90','CZK'),249.9);
  assert.equal(helpers.parseApplePayAmount('1,234.50','USD'),null);
  assert.equal(helpers.parseApplePayAmount('-100','CZK'),null);
  const data=helpers.parseApplePayRaw('Проверка Apple Pay\nМагазин: Lidl\nСумма: 249,90\nВалюта: CZK\nДата: 2026-12-10');
  assert.equal(data.merchant,'Lidl');assert.equal(data.amount,249.9);
  assert.equal(helpers.applePayCategory(data.merchant),'food');
  assert.equal(helpers.applePayCanAuto(data,{enabled:true,auto:true},{currency:'CZK',monthKey:'2026-12'}),true);
  assert.equal(helpers.applePayCanAuto(data,{enabled:true,auto:true},{currency:'UAH',monthKey:'2026-12'}),false);
  assert.equal(helpers.applePayCanAuto({...data,test:true},{enabled:true,auto:true},{currency:'CZK',monthKey:'2026-12'}),false);
  assert.equal(helpers.applePayCanAuto({...data,merchant:'Unknown'},{enabled:true,auto:true},{currency:'CZK',monthKey:'2026-12'}),false);
  assert.equal(helpers.parseApplePayRaw('Магазин: Lidl\nСумма: 100\nДата: 2026-12-10'),null);
  assert.ok(rules.includes('match /paymentImportOwners/{uid}/devices/{deviceToken}'));
  assert.ok(rules.includes("request.resource.data.status == 'pending'"));
  assert.ok(rules.includes('allow get, list: if owner();'));
  assert.ok(html.includes("tx.update(op.ref,{status:'imported',processedAt:api.serverTimestamp()})"));
  assert.ok(html.includes("crypto.subtle.digest('SHA-256'"));
}

// Collapsed settings preserve IDs and both installation guides.
{
  for(const key of ['account','budgets','currency','appearance','cloud','apple','backup','install','share','transfer']){
    assert.ok(html.includes('<details class="feature-card settings-disclosure" id="settings-'+key+'">'));
  }
  assert.ok(html.includes('if(syncConflictInfo)openSettingsSection'));
  assert.ok(html.includes('id="welcomeInstallDialog"'));
  assert.ok(html.includes('data-install-platform="ios"'));
  assert.ok(html.includes('data-install-platform="android"'));
  assert.ok(html.includes('Установить и создать ярлык'));
  assert.ok(html.includes('Добавить на экран «Домой»'));
}

{
  const date=runTestContext(between('    function defaultPurchaseDate(', '    function renderExpenseKind(')+'\ndefaultPurchaseDate');
  assert.equal(date('2026-12',new Date(2026,11,10,12)), '2026-12-10');
  assert.equal(date('2027-01',new Date(2026,11,10,12)), '');
  assert.ok(html.includes('id="dashboardAddExpenseBtn"'));
  assert.ok(html.includes('id="baseIncomeDetails"'));
  assert.ok(html.includes('id="dashboardRecentList"'));
  assert.ok(html.includes('id="expensePurchaseKind"'));
  assert.ok(html.includes('id="expensePhotoDetails"'));
  assert.ok(html.includes("paidCheckbox.checked = true;\n        oneTimeCheckbox.checked = true;"));
  assert.ok(html.includes("state.bills.filter(b=>!b.paid).slice(0,5)"));
  assert.ok(html.includes("id=\"deleteExpenseFromFormBtn\""));
}

{
  const name=runTestContext(between('    function nextSuggestedTitle(', '    function suggestedOperationTitle(')+'\nnextSuggestedTitle');
  assert.equal(name('Другое',true,'Продукты'),'Продукты');
  assert.equal(name('АТБ',false,'Транспорт'),'АТБ');
  assert.equal(name('',false,'Транспорт'),'Транспорт');
  const f=runTestContext(financialFunctions+'\n({incomeParticipantTotals,budgetTotals,incomeDetailFields})',{validPurchaseDate:x=>x==='2026-12-10'?x:''});
  const budget={type:'shared',incomeMode:'split',incomePartner1:100,incomePartner2:200,extraIncomes:[{amount:50,recipient:'partner1'},{amount:20,recipient:'shared'},{amount:10}],bills:[]};
  assert.equal(f.incomeParticipantTotals(budget).partner1,150);
  assert.equal(f.incomeParticipantTotals(budget).unassigned,10);
  assert.equal(Object.values(f.incomeParticipantTotals(budget)).reduce((a,b)=>a+b,0),f.budgetTotals(budget).totalIncome);
  assert.equal(f.incomeDetailFields({recipient:'partner2',incomeDate:'2026-12-10'}).recipient,'partner2');
  assert.equal(f.incomeDetailFields({recipient:'invalid'}).recipient,undefined);
  const stats=runTestContext(financialFunctions+between('    function statisticsRows(', '    function renderCategoryBreakdown(')+'\n({statisticsRows,previousCalendarMonth})');
  const sb={...budget,monthKey:'2026-12',bills:[{amount:100,paid:true},{amount:200,paid:false}],history:[{monthKey:'2026-11',paidBills:75,totalBills:100,bills:[{amount:50,paid:true}]}]};
  assert.equal(stats.statisticsRows(sb,'2026-12','paid').total,100);
  assert.equal(stats.statisticsRows(sb,'2026-12','planned').total,300);
  assert.equal(stats.statisticsRows(sb,'2026-11','paid').itemized,50);
  assert.equal(stats.previousCalendarMonth('2026-01'),'2025-12');
  const goal=runTestContext(between('    function goalDeadline(', '    function normalizeGoals(')+'\n({goalDeadline,goalMonthlyTarget})');
  assert.equal(goal.goalDeadline('2026-02-30'),'');
  assert.equal(goal.goalMonthlyTarget(1200,'2027-02-01',new Date(2026,11,10)),400);
  assert.ok(html.includes('id="goalSourceDialog"'));
  assert.ok(html.includes('data-goal-fund='));
  assert.ok(html.includes('class="history-month bg-white'));
  assert.ok(html.includes("titleAuto:document.getElementById"));
}

{
  const custom=runTestContext(financialFunctions+between('    function normalizeCategoryLimits(', '    function renderCategoryLimits(')+'\n({normalizeCustomCategories,normalizeExpenseCategory,expenseCategories,normalizeCategoryLimits})',{CATEGORIES:[{id:'other',label:'Другое',icon:'📦'}]});
  const id='custom_'+'a'.repeat(24);
  const c={id,label:'Кофе',icon:'☕',archived:true};
  assert.equal(custom.normalizeCustomCategories([c,c])[0].label,'Кофе');
  assert.equal(custom.normalizeCustomCategories([c,c]).length,1);
  assert.equal(custom.normalizeExpenseCategory(id),id);
  assert.equal(custom.expenseCategories({customCategories:[c],bills:[{category:id}]}).find(x=>x.id===id).archived,true);
  assert.equal(custom.normalizeCategoryLimits({[id]:500})[id],500);
  assert.equal(custom.expenseCategories({bills:[{category:id}]}).find(x=>x.id===id).archived,true);
  const merged=concurrentMerge({...concurrentBase,customCategories:[]},{...concurrentBase,customCategories:[c]},{...concurrentBase,customCategories:[]});
  assert.equal(merged.customCategories[0].label,'Кофе');
  const undo=runTestContext(between('    function undoMatches(', '    function renderExpenseUndo(')+'\nundoMatches');
  const record={scope:'A',month:'2026-12',currency:'UAH',expires:100,bill:{id:'x',photoRefs:['a'.repeat(48)]}};
  assert.equal(undo(record,'A','2026-12','UAH',[],99),true);
  assert.equal(undo(record,'A','2026-12','UAH',[],100),false);
  assert.equal(undo(record,'B','2026-12','UAH',[],99),false);
  assert.equal(undo(record,'A','2026-11','UAH',[],99),false);
  assert.equal(undo(record,'A','2026-12','EUR',[],99),false);
  assert.equal(undo(record,'A','2026-12','UAH',[{id:'x'}],99),false);
  assert.ok(html.includes('id="goalDeadlineInput" class="feature-control" type="date"'));
  assert.ok(html.includes('input.showPicker()'));
  assert.ok(html.includes('id="settings-categories"'));
  assert.ok(html.includes('id="dashboardApplePayBtn"'));
  assert.ok(html.includes('id="expenseUndoBar"'));
}

{
  const newer=runTestContext(between('    function isNewerAppVersion(', '    function renderAppUpdate(')+'\nisNewerAppVersion');
  assert.equal(newer('1.10.0','1.6.0'),true);
  assert.equal(newer('1.6.0','1.6.0'),false);
  assert.equal(newer('1.5.99','1.6.0'),false);
  assert.equal(newer('2.0.0','1.6.0'),true);
  assert.equal(newer('bad','1.6.0'),false);
  assert.ok(html.includes('id="onboardingDialog"'));
  assert.ok(html.includes('id="settings-help"'));
  assert.ok(html.includes('id="desktopSettingsBtn"'));
  assert.ok(html.includes('id="appUpdateBanner"'));
  assert.ok(html.includes('categoryVisual(cat)'));
  assert.ok(html.includes("document.querySelector('.sheet-backdrop.open,dialog[open]')"));
  assert.ok(html.includes('pendingLocalSync||syncConflictInfo||localSaveFailed'));
  assert.ok(html.includes("const APP_VERSION='1.6.12'"));
}

{
  // Desktop sheets must be centered by the backdrop, after mobile defaults.
  const mobile=html.indexOf('.sheet-backdrop.open .bottom-sheet {');
  const desktop=html.indexOf('.sheet-backdrop{display:grid;grid-template:minmax(0,1fr) / minmax(0,1fr);place-items:center;');
  assert.ok(mobile>=0 && desktop>mobile);
  assert.ok(html.includes('.sheet-backdrop > .bottom-sheet{position:relative;inset:auto;'));
  assert.ok(html.includes('max-height:100%;min-height:0;margin:0!important;box-sizing:border-box;overflow-y:auto;'));
  assert.ok(html.includes('.sheet-backdrop.open > .bottom-sheet{transform:none}'));
  assert.ok(!html.includes('transform:translate(-50%,65vh)'));
}

{
  const checks=runTestContext(between('    function budgetDeletionRevisionMatches(', '    async function deleteBudgetFromWorkspace(')+'\n({budgetDeletionRevisionMatches,cachedBudgetWasDeleted})');
  const b={id:'x',name:'budget'}, baseline={revision:2,remotePayload:'remote',localPayload:JSON.stringify(b)};
  assert.equal(checks.budgetDeletionRevisionMatches(null,null),true);
  assert.equal(checks.budgetDeletionRevisionMatches({revision:2,payload:'remote'},baseline),true);
  assert.equal(checks.budgetDeletionRevisionMatches({revision:3,payload:'remote'},baseline),false);
  assert.equal(checks.budgetDeletionRevisionMatches({revision:2,payload:'remote'},null),false);
  const settings={kind:'account',docId:'x'};
  assert.equal(checks.cachedBudgetWasDeleted(b,settings,new Set(),baseline,false),true);
  assert.equal(checks.cachedBudgetWasDeleted(b,settings,new Set(['x']),baseline,false),false);
  assert.equal(checks.cachedBudgetWasDeleted(b,settings,new Set(),baseline,true),false);
  assert.equal(checks.cachedBudgetWasDeleted({...b,name:'changed'},settings,new Set(),baseline,false),false);
  assert.ok(html.includes('data-action="delete-space"'));
  assert.ok(html.includes('tx.delete(ref)'));
  assert.ok(!html.includes('!accountWorkspace && spacesStore.spaces.length > 1'));
  assert.ok(html.includes('--app-font: Arial, Roboto'));
  assert.ok(html.includes('.font-extrabold{font-weight:700}'));
  assert.ok(rules.includes("allow delete: if isOwner() && budgetId.matches('[a-f0-9]{64}');"));
}

{
  assert.ok(html.includes('id="readable-typography"'));
  assert.ok(html.includes('.text-xs {font-size:14px;line-height:1.4}'));
  assert.ok(html.includes('.text-sm {font-size:15px;line-height:1.45}'));
  assert.ok(html.includes('select, textarea {font-size:16px;line-height:1.45}'));
  assert.ok(html.includes('font-size:clamp(11px,3vw,13px)'));
  assert.ok(html.includes('budget-preview-pwa-v62'));
  assert.ok(sw.includes('budget-preview-pwa-v62'));
}

{
  // Exercise the real navigation function in an isolated mocked UI.
  const calls=[],placeholder={id:'temporary'},existing={id:'shared'};
  const context=createTestContext({
    accountWorkspace:null,accountRestoreAllowed:true,state:placeholder,
    temporaryWelcomeBudgets:new WeakSet([placeholder]),
    document:{body:{dataset:{}}},
    window:{location:{href:'https://example.com/app/'},history:{replaceState:(_a,_b,url)=>calls.push(url)},scrollTo:()=>{}},
    URL,rememberWorkspaceMode:mode=>calls.push(mode),renderWelcomeActions:()=>{},
    showBudgetWorkspace:()=>calls.push('workspace'),switchTab:name=>calls.push(name),
    openSettingsSection:name=>calls.push(name)
  });
  const open=vm.runInContext(between('    function openDeviceBudgetWorkspace(', '    function showBudgetWorkspace(')+'\nopenDeviceBudgetWorkspace',context);
  open();
  assert.equal(context.document.body.dataset.deviceBudgets,'true');
  assert.equal(context.accountRestoreAllowed,false);
  assert.ok(calls.some(x=>String(x).endsWith('#device-budgets')));
  context.state=existing;calls.length=0;open();
  assert.deepEqual(calls,['device','workspace','cloud','budgets']);
  context.accountWorkspace={uid:'owner'};calls.length=0;open();assert.equal(calls.length,0);
  assert.ok(html.includes('leaveAccountWorkspace(false,true)'));
  assert.ok(html.includes('id="deviceJoinBudgetBtn"'));
  assert.ok(html.includes('id="deviceReturnGoogleBtn"'));
  assert.ok(html.includes('if(startupIntent.deviceLink&&!startupIntent.invitation)openDeviceBudgetWorkspace()'));
  assert.ok(html.includes('const projects=availableDeviceCloudProjects()'));
  assert.ok(html.includes('projectId?availableDeviceCloudProjects().get(projectId)'));
}

{
  const registry=runTestContext(between('    function sharedRegistryRecord(', '    function sharedRegistryIdentity(')+'\n({sharedRegistryRecord,validSharedRegistryRecord,sharedRegistryConfig,matchingSharedRoom})');
  const secret='a'.repeat(64),budget={type:'shared',roomCode:secret,name:'Наш бюджет',icon:'💑'};
  const settings={secret,config:{projectId:'test-project',apiKey:'key',authDomain:'test-project.firebaseapp.com'},joinOnly:false};
  const record=registry.sharedRegistryRecord(budget,settings);
  assert.ok(record);
  assert.equal(registry.sharedRegistryRecord({...budget,type:'personal'},settings),null);
  assert.equal(registry.sharedRegistryRecord(budget,{...settings,joinOnly:true}),null);
  assert.equal(registry.validSharedRegistryRecord({...record,secret:'short'}),false);
  assert.equal(registry.validSharedRegistryRecord({...record,authDomain:'https://evil.example'}),false);
  assert.equal(registry.matchingSharedRoom(budget,settings,record),true);
  assert.equal(registry.matchingSharedRoom(budget,{...settings,config:{...settings.config,projectId:'other'}},record),false);
  assert.equal(registry.sharedRegistryConfig(record).projectId,'test-project');
  assert.ok(html.includes("'users',uid,'sharedBudgetLinks'"));
  assert.ok(html.includes('joinOnly:true'));
  assert.ok(html.includes('id="linkSharedBudgetsBtn"'));
  assert.ok(html.includes('id="deviceRefreshSharedBtn"'));
  assert.ok(rules.includes('match /users/{uid}/sharedBudgetLinks/{linkId}'));
  assert.ok(rules.includes('allow get, list: if ownsLinks();'));
  assert.ok(rules.includes('allow create, update: if ownsLinks() && validLink();'));
}

{
  const helpers=runTestContext(between('    function parseApplePayAmount(', '    async function applePayBillId(')+'\n({parseApplePayRaw,applePayCanAuto})',{normalizeMoney:n=>Math.round(n*100)/100,validPurchaseDate:x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)?x:''});
  const test=helpers.parseApplePayRaw('ANDROID|TEST|monobank|1.00|UAH|2026-12-11');
  assert.equal(test.test,true);
  assert.equal(test.amount,1);
  const review=helpers.parseApplePayRaw('ANDROID|REVIEW|Privat24|10,50|UAH|2026-12-11');
  assert.equal(review.amount,10.5);
  assert.equal(review.source,'android-beta');
  assert.equal(helpers.applePayCanAuto({...review,merchant:'Lidl'},{enabled:true,auto:true,platform:'android-beta'},{currency:'UAH',monthKey:'2026-12'}),false);
  for(const invalid of ['ANDROID|REVIEW|monobank|-10|UAH|2026-12-11','ANDROID|REVIEW|monobank|10|USD|2026-12-11','ANDROID|REVIEW|monobank|10|UAH|2026-12-11|extra|unexpected','ANDROID|REVIEW|monobank|0|UAH|2026-12-11'])assert.equal(helpers.parseApplePayRaw(invalid),null);
  assert.ok(rules.includes('match /androidBetaAccess/{uid}'));
  assert.ok(rules.includes('allow list, create, update, delete: if false;'));
  assert.ok(rules.includes('androidBetaEnabled(uid)'));
  assert.ok(rules.includes('&& validImportRaw();'));
  assert.ok(html.includes('BETA_REVIEW_REQUIRED'));
  assert.ok(html.includes('id="androidBetaConnectBtn"'));
}

{
  const result=runTestContext(between('    function betaAccessResult(', '    async function refreshAndroidBetaAccess(')+'\nbetaAccessResult');
  assert.equal(result(false,undefined),'missing');
  assert.equal(result(true,true),'allowed');
  assert.equal(result(true,false),'disabled');
  assert.equal(result(true,'true'),'invalid');
  assert.ok(html.includes('id="betaAccessRefreshBtn"'));
  assert.ok(html.includes("error?.code==='permission-denied'?'permission'"));
  assert.ok(html.includes('sequence===androidBetaCheckSequence'));
}

{
  const helpers=runTestContext(between('    function parseApplePayAmount(', '    async function applePayBillId(')+'\n({parseApplePayRaw,applePayCategory,purchaseReviewCategory,applePayCanAuto})',{normalizeMoney:n=>Math.round(n*100)/100,validPurchaseDate:x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)?x:''});
  const ms=helpers.parseApplePayRaw('ANDROID|REVIEW|monobank|230.00|UAH|2026-12-14|Microsoft');
  assert.equal(ms.merchant,'Microsoft');assert.equal(ms.bank,'monobank');assert.equal(ms.amount,230);
  assert.equal(helpers.purchaseReviewCategory(ms),'subscriptions');
  assert.equal(helpers.applePayCanAuto(ms,{enabled:true,auto:true,platform:'android-beta'},{currency:'UAH',monthKey:'2026-12'}),false);
  const atb=helpers.parseApplePayRaw('ANDROID|REVIEW|monobank|105.04|UAH|2026-12-11|АТБ');
  assert.equal(atb.amount,105.04);assert.equal(helpers.purchaseReviewCategory(atb),'food');
  const billa=helpers.parseApplePayRaw('Проверка Apple Pay\nМагазин:Billa 219\nСумма:179,6\nВалюта:CZK\nДата:2026-12-11');
  assert.equal(billa.amount,179.6);assert.equal(billa.merchant,'Billa 219');assert.equal(helpers.purchaseReviewCategory(billa),'food');
  assert.equal(helpers.parseApplePayRaw('Магазин:Billa 219\nСумма:179,6'),null);
  assert.equal(helpers.parseApplePayRaw('ANDROID|REVIEW|monobank|1.00|UAH|2026-12-14').hasMerchant,false);
  assert.equal(helpers.parseApplePayRaw('ANDROID|REVIEW|monobank|1.00|UAH|2026-12-14|Microsoft|Balance'),null);
  assert.equal(helpers.parseApplePayRaw('ANDROID|REVIEW|monobank|1.00|UAH|2026-12-14|Microsoft\nБаланс 123'),null);
  assert.equal(helpers.parseApplePayRaw('ANDROID|REVIEW|monobank|1.00|UAH|2026-12-14|1234567890'),null);
  assert.ok(html.includes('titleInput.value=data.source'));
  assert.ok(rules.includes('[A-Za-zА-Яа-яІіЇїЄєҐґ0-9 .&()_+-]{0,79}'));
}

{
  const choose=runTestContext(between('    function shouldRestoreAccountMode(', '    function sharedRegistryRecord(')+'\nchooseStartupWorkspace');
  assert.equal(choose({uid:'owner',mode:'',deviceLink:false,invitation:false}),'account');
  assert.equal(choose({uid:'owner',mode:'account',deviceLink:false,invitation:false}),'account');
  assert.equal(choose({uid:'owner',mode:'device',deviceLink:false,invitation:false}),'device');
  assert.equal(choose({uid:'owner',mode:'account',deviceLink:true,invitation:false}),'device');
  assert.equal(choose({uid:'owner',mode:'account',deviceLink:false,invitation:true}),'device');
  assert.equal(choose({uid:null,mode:'account',deviceLink:false,invitation:false}),'guest');
  assert.ok(html.includes('data-startup="true"'));
  assert.ok(html.includes('await initializeGoogleAccount(readAccountConfig());'));
  assert.ok(html.includes("if(!await openGoogleAccountBudgets(preferred))throw Error('ACCOUNT_NOT_READY');"));
  assert.ok(html.includes("rememberWorkspaceMode('device',true)"));
  assert.ok(!html.includes('JSON.stringify(state)===initialPayload'));
  assert.ok(html.includes('(enteringAccount||found.id!==state.id)'));
  assert.ok(html.includes('else void startInitialWorkspace();'));
  assert.ok(html.includes("window.addEventListener('pageshow'"));
}

{
  const values=new Map(),guest={id:'local'},shared={id:'shared'},personal={id:'personal'};
  const ctx=createTestContext({
    ACCOUNT_PROJECT_ID:'project',ACCOUNT_MODE_KEY:'legacy',localStorage:{getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},
    accountUser:{uid:'owner'},accountClient:{auth:{currentUser:{uid:'owner'}}},accountWorkspace:null,
    state:shared,temporaryWelcomeBudgets:new WeakSet(),document:{body:{dataset:{startup:'false',landing:'false'}}},accountIdentityMatches:()=>true
  });
  const api=vm.runInContext(between('    function startupModeKey(', '    function sharedRegistryRecord(')+'\n({rememberViewedBudget,readLastViewedBudget,readStartupMode,selectLastViewedBudget,rememberWorkspaceMode})',ctx);
  api.rememberViewedBudget();
  assert.equal(api.readLastViewedBudget('owner').id,'shared');
  assert.equal(api.readStartupMode('owner'),'device');
  assert.equal(api.readLastViewedBudget('other'),null);
  assert.equal(api.selectLastViewedBudget([guest,shared],api.readLastViewedBudget('owner'),'device','local').id,'shared');
  assert.equal(api.selectLastViewedBudget([guest],api.readLastViewedBudget('owner'),'device','local').id,'local');
  assert.equal(api.selectLastViewedBudget([personal],api.readLastViewedBudget('owner'),'account','personal').id,'personal');
  ctx.state=personal;ctx.accountWorkspace={uid:'owner'};
  ctx.document.body.dataset.startup='true';api.rememberViewedBudget();
  assert.equal(api.readLastViewedBudget('owner').id,'shared');
  ctx.document.body.dataset.startup='false';api.rememberViewedBudget();
  assert.equal(api.readLastViewedBudget('owner').id,'personal');
  assert.equal(api.readStartupMode('owner'),'account');
  ctx.accountClient.auth.currentUser.uid='other';ctx.state=guest;api.rememberViewedBudget();
  assert.equal(api.readLastViewedBudget('owner').id,'personal');
  assert.ok(html.includes('await activateCloudForCurrentBudget();assertStartupCloudReady();'));
  assert.ok(html.includes("selectLastViewedBudget(spacesStore.spaces,preferred,'account',state.id)"));
}

{
  const values=new Map(),scope={uid:'owner',projectId:'p'};
  const ctx=createTestContext({accountUser:{uid:'owner'},accountClient:{auth:{currentUser:{uid:'owner'}},config:{projectId:'p'}},accountWorkspace:null,
    spacesStore:{spaces:[{id:'same',name:'Shared',type:'shared',currency:'UAH'}]},temporaryWelcomeBudgets:new WeakSet(),
    normalizeCurrency:x=>x||'UAH',scopedBudgetKey:(key,s)=>s?s.uid+':'+key:key,SPACES_STORE_KEY:'spaces',CLOUD_SETTINGS_KEY:'cloud',
    localStorage:{getItem:k=>values.get(k)||null},loadCloudSettings:()=>({config:{}}),accountIdentityMatches:()=>true});
  values.set('owner:spaces',JSON.stringify({spaces:[{id:'same',name:'Personal',type:'personal',currency:'EUR'}]}));
  values.set('owner:cloud_space_v2_same',JSON.stringify({kind:'account',config:{},docId:'a'.repeat(64)}));
  values.set('spaces',JSON.stringify(ctx.spacesStore));
  const api=vm.runInContext(between('    let unifiedPrivateCatalog=', '    async function refreshUnifiedBudgetCatalogue(')+'\n({unifiedBudgetRows,budgetCatalogueRows})',ctx);
  assert.equal(api.unifiedBudgetRows().length,2);
  assert.equal(api.unifiedBudgetRows()[0].mode,'account');
  assert.equal(api.unifiedBudgetRows()[1].mode,'device');
  ctx.accountClient.auth.currentUser.uid='other';
  assert.equal(api.unifiedBudgetRows().length,1);
  ctx.accountClient.auth.currentUser.uid='owner';ctx.accountWorkspace=scope;ctx.spacesStore={spaces:[{id:'same',name:'Personal',type:'personal'}]};
  assert.equal(api.unifiedBudgetRows().length,2);
  assert.equal(api.unifiedBudgetRows()[1].name,'Shared');
  assert.ok(html.includes('data-space-mode="\${sp.mode}"'));
  assert.ok(html.includes('if(state.id!==id||(accountWorkspace?\'account\':\'device\')!==mode)return false;'));
  assert.ok(html.includes('if(!leaveAccountWorkspace(false,false,true))return false;'));
  assert.ok(html.includes("if(privateAvailable)select.add(new Option(uiText('Личное облако Google'),'account'));"));
}

// Interface language is independent from budget storage and the purchase protocol.
{
  const translate=vm.runInContext('translateUiText',localeVM);
  const normalize=vm.runInContext('normalizeUiLanguage',localeVM);
  const read=vm.runInContext('readUiLanguage',localeVM);
  const key=vm.runInContext('UI_LANGUAGE_KEY',localeVM);
  const uk=source=>translate(source,'uk');
  assert.equal(normalize('en'),'ru');
  assert.equal(read({getItem:()=>null}),'ru');
  assert.equal(read({getItem:k=>k===key?'uk':null}),'uk');
  assert.equal(read({getItem:()=>{throw Error('blocked');}}),'ru');
  assert.equal(translate('Расходы','ru'),'Расходы');
  assert.equal(uk('Расходы'),'Витрати');
  assert.equal(uk('Язык интерфейса'),'Мова інтерфейсу');
  assert.equal(uk('  Настройки  '),'  Налаштування  ');
  assert.equal(uk('<option value="all">Все категории</option>'),'<option value="all">Усі категорії</option>');
  assert.equal(uk('<button title="Удалить бюджет">Изменить</button>'),'<button title="Видалити бюджет">Змінити</button>');
  assert.ok(sw.includes('./i18n.js?v=1.6.12'));
  assert.ok(html.includes('id="languagePreferenceSelect"'));
  assert.ok(html.includes('id="welcomeLanguageSelect"'));
  const catVM=vm.createContext({uiText:uk,uiLocale:()=> 'uk-UA',CATEGORIES:[{id:'food',label:'Продукты и еда'},{id:'other',label:'Другое'}]});
  vm.runInContext(financialFunctions,catVM);
  const sample={customCategories:[{id:'custom_'+'1'.repeat(24),label:'Продукты и еда',icon:'☕'}],goals:[],bills:[],history:[]};
  catVM.sample=sample;
  const categories=vm.runInContext('expenseCategories(sample)',catVM);
  assert.equal(categories[0].id,'food');
  assert.equal(categories[0].label,'Продукти та їжа');
  assert.equal(categories[2].label,'Продукты и еда');
  assert.equal(sample.customCategories[0].label,'Продукты и еда');
  const parser=vm.runInNewContext(between('    function parseApplePayAmount(', '    async function applePayBillId(')+'\nparseApplePayRaw',{uiText:uk,normalizeMoney:n=>Math.round(n*100)/100,validPurchaseDate:x=>x});
  assert.equal(parser('ANDROID|REVIEW|monobank|618.70|UAH|2026-12-14|Маркетопт').amount,618.7);
  assert.equal(parser('Магазин: Steam\nСумма: 209\nВалюта: UAH\nДата: 2026-12-14').merchant,'Steam');
  const selects=['languagePreferenceSelect','welcomeLanguageSelect'].map(id=>({id,value:'',addEventListener(_,fn){this.change=fn;}}));
  const writes=[],messages=[];
  let reloads=0,route='';
  const context=vm.createContext({uiLanguage:'ru',uiText:uk,normalizeUiLanguage:normalize,UI_LANGUAGE_KEY:key,URL,
    document:{getElementById:id=>selects.find(s=>s.id===id),querySelector:()=>null},
    window:{localStorage:{setItem:(...args)=>writes.push(args)},location:{href:'https://example.test/Family-Budget-Test/',reload:()=>reloads++},history:{state:null,replaceState:(_,__,url)=>route=url}},
    navigator:{onLine:true},expensePhotoSession:null,accountBusy:false,manualSaveBusy:false,syncSession:null,expenseUndo:null,localSaveFailed:false,pendingLocalSync:false,syncConflictInfo:null,showToast:message=>messages.push(message)});
  vm.runInContext(between('    function bindLanguagePreference(', '    function bindEvents(')+'\nbindLanguagePreference()',context);
  assert.equal(selects[0].value,'ru');
  context.pendingLocalSync=true;selects[0].value='uk';selects[0].change();
  assert.equal(writes.length,0);assert.equal(reloads,0);
  context.pendingLocalSync=false;selects[0].value='uk';selects[0].change();
  assert.deepEqual(writes,[[key,'uk']]);assert.equal(reloads,1);assert.ok(route.endsWith('#cloud'));
  console.log('Language preference, translation and payment protocol validation passed');
}
