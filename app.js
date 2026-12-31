/* ━━━ 상수 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
const API_URL = "https://script.google.com/macros/s/AKfycbxHeNYJBcw-Iy0gUCx9uBpXLXyEqgIsDhxXNur-Yl1PXR-JtpH8FevIrDaUXYXzG2H7gA/exec";
const CATEGORIES = { "Hat":"모자","Gloves":"장갑","Shoes":"신발","Bag":"가방","Badge":"배지","Hairpin":"헤어핀","Charm":"부적","Watch":"손목시계","Necklace":"목걸이" };
const CATEGORY_ORDER = ["Hat","Gloves","Shoes","Bag","Badge","Hairpin","Charm","Watch","Necklace"];
const BASE_IMG = "./images";
function iconFor(category, tier) {
    return tier === 0 ? `${category.toLowerCase()}_useall.webp` : `Equipment_Icon_${category}_Tier${tier}.png`;
}

/* ━━━ 상태 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
let GLOBAL_RAW_DATA = [];
let activeModalInfo  = null;
let _activeFilter    = 'all';
let _lastSortedArea  = null;
let _lastGlobalAvg   = 0;
let _lastHData       = {};
let _mulN = 1, _mulH = 1;
let _invDebounceTimer = null;

/* ━━━ 하드 소탕 자동 초기화 (매일 새벽 4시) ━ */
function checkHardReset() {
    const now = new Date();
    // 오늘 새벽 4시 기준점
    const reset4am = new Date(now);
    reset4am.setHours(4, 0, 0, 0);
    // 현재가 4시 이전이면 어제 새벽 4시가 기준
    if (now < reset4am) reset4am.setDate(reset4am.getDate() - 1);

    const lastReset = parseInt(localStorage.getItem('ba_hard_reset_ts') || '0');
    if (lastReset < reset4am.getTime()) {
        localStorage.setItem('ba_hard_count', '{}');
        localStorage.setItem('ba_hard_reset_ts', String(reset4am.getTime()));
        if (lastReset > 0) showToast('🔄 새벽 4시가 지나 하드 소탕 횟수가 자동 초기화되었습니다.', 'info', 4000);
    }
}

/* ━━━ 토스트 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function showToast(msg, type = 'info', duration = 2800) {
    const c = document.getElementById('toast-container');
    const t = document.createElement('div');
    t.className = `toast ${type}`;
    t.textContent = msg;
    c.appendChild(t);
    requestAnimationFrame(() => requestAnimationFrame(() => t.classList.add('show')));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 350); }, duration);
}

/* ━━━ 로딩 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function setLoading(on) {
    document.getElementById('loading').classList.toggle('active', on);
}

/* ━━━ 초기화 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
window.addEventListener('load', () => {
    const savedCode = localStorage.getItem('ba_friend_code');
    if (savedCode) document.getElementById('friendCode').value = savedCode;
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
    const savedCap = localStorage.getItem('ba_inv_cap');
    if (savedCap) { const el = document.getElementById('invCap'); if (el) el.value = savedCap; }
    drawTierExclude();
    checkHardReset();

    const toggleBtn  = document.getElementById('toggleInventoryBtn');
    const invWrapper = document.getElementById('inventoryWrapper');
    if (toggleBtn && invWrapper) {
        const isCollapsed = localStorage.getItem('ba_inventory_collapsed') === 'true';
        if (isCollapsed) { invWrapper.classList.add('collapsed'); toggleBtn.textContent = '▶ 펼치기'; }
        toggleBtn.addEventListener('click', () => {
            const collapsed = invWrapper.classList.toggle('collapsed');
            toggleBtn.textContent = collapsed ? '▶ 펼치기' : '▼ 접기';
            localStorage.setItem('ba_inventory_collapsed', String(collapsed));
        });
    }
    autoInit();
});

/* ━━━ API: 초기 로드 ━━━━━━━━━━━━━━━━━━━━━━ */
const ITEM_CACHE = 'ba_items_v1';
const REFRESH_MS = 5 * 60 * 1000;
let fetchingItems = false, lastAttempt = 0;

function validateItems(rows) {
    const missing = new Set(FARMING_DATA.map(i => i.category + '_' + i.tier));
    if (!Array.isArray(rows) || rows.length !== missing.size) throw Error('장비 수 불일치');
    const validText = s => typeof s === 'string' && s.trim() && !/[<>]/.test(s);
    return rows.map(({category, tier, name_ko, mission_drops}) => {
        if (!CATEGORY_ORDER.includes(category) || !Number.isInteger(tier) ||
            !missing.delete(category + '_' + tier) || !validText(name_ko) || !Array.isArray(mission_drops))
            throw Error('장비 정보 오류');
        const seen = new Set();
        const drops = mission_drops.map(d => {
            const rate = d.rates_percent?.[0];
            const expected = d.expected === undefined ? rate / 100 : d.expected;
            const label = d.label ?? (rate + '%');
            if (typeof d.mission !== 'string' || !/^[1-9]\d*-[1-9]\d*H?$/.test(d.mission) ||
                seen.has(d.mission) || !Number.isFinite(rate) || rate < 0 || rate > 100 ||
                !Number.isFinite(expected) || expected < 0 || !validText(label))
                throw Error('보상 정보 오류');
            seen.add(d.mission);
            return {mission:d.mission, expected, label, rates_percent:[rate]};
        });
        return {category,tier,name_ko,mission_drops:drops};
    });
}

function itemStatus(text, ok) {
    document.getElementById('load-status').textContent = text;
    document.getElementById('statusDot').className = 'ba-status-dot ' + (ok ? 'ok' : 'err');
}

async function refreshItems() {
    if (fetchingItems || document.hidden) return;
    fetchingItems = true;
    lastAttempt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await fetch(API_URL, {cache:'no-store', signal:controller.signal});
        if (!res.ok) throw Error('시트 연결 오류');
        const payload = await res.json();
        if (!payload.success) throw Error('시트 응답 오류');
        const items = validateItems(payload.farming_data);
        const json = JSON.stringify(items);
        if (json !== JSON.stringify(GLOBAL_RAW_DATA)) {
            GLOBAL_RAW_DATA = items;
            try { localStorage.setItem(ITEM_CACHE, json); } catch { /* 저장 공간 부족 시 메모리만 사용 */ }
            // 입력 중인 수량과 열려 있는 소탕 창은 다시 그리지 않는다.
            for (const item of items) {
                const wrap = document.getElementById(item.category + '_T' + item.tier)?.closest('.item-input');
                if (wrap) {
                    wrap.title = item.name_ko;
                    const img = wrap.querySelector('img');
                    if (img) img.alt = item.name_ko;
                }
            }
            runAnalysis();
        }
        itemStatus('시트 동기화 완료', true);
    } catch (e) {
        itemStatus('시트 오류 · 이전 자료 사용', false);
        console.warn('장비 갱신 실패', e.message);
    } finally {
        clearTimeout(timer);
        fetchingItems = false;
    }
}

function autoInit() {
    GLOBAL_RAW_DATA = FARMING_DATA;
    try {
        const cached = localStorage.getItem(ITEM_CACHE);
        if (cached) GLOBAL_RAW_DATA = validateItems(JSON.parse(cached));
    } catch { /* 손상된 캐시는 무시 */ }
    document.getElementById('app-content').style.display = 'block';
    drawInventory();
    runAnalysis();
    refreshItems();
    setInterval(refreshItems, REFRESH_MS);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastAttempt > 60000) refreshItems();
    });
}

/* ━━━ API: 불러오기 ━━━━━━━━━━━━━━━━━━━━━━━ */
async function syncLoad() {
    const code = document.getElementById('friendCode').value.trim();
    if (!code) return showToast('코드를 입력하세요.', 'warning');
    setLoading(true);
    try {
        const res  = await fetch(`${API_URL}?id=${encodeURIComponent(code)}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.success) {
            const incoming = JSON.parse(data.user.inv || '{}');
            if (!incoming || Array.isArray(incoming) || typeof incoming !== 'object' || !Object.keys(incoming).length)
                return showToast('저장된 인벤토리가 없어 현재 수량을 유지합니다.', 'warning');
            // 같은 친구 코드의 이전 저장본에는 만능 설계도 키가 없다.
            if (localStorage.getItem('ba_friend_code') === code) {
                const current = JSON.parse(localStorage.getItem('ba_inv_data') || '{}');
                for (const cat of CATEGORY_ORDER) {
                    const key = `${cat}_T0`;
                    if (key in current && !(key in incoming)) incoming[key] = current[key];
                }
            }
            localStorage.setItem('ba_inv_data', JSON.stringify(incoming));
            localStorage.setItem('ba_hard_count',  data.user.hard);
            localStorage.setItem('ba_friend_code', code);
            drawInventory(); runAnalysis();
            showToast('✅ 동기화 완료!', 'success');
        } else showToast('❌ 코드를 찾을 수 없습니다.', 'error');
    } catch (e) { showToast('❌ 불러오기 실패: 네트워크 오류', 'error'); console.error(e); }
    finally { setLoading(false); }
}

/* ━━━ API: 저장 ━━━━━━━━━━━━━━━━━━━━━━━━━━ */
async function syncSave() {
    const code = document.getElementById('friendCode').value.trim();
    if (!code) return showToast('코드를 입력하세요.', 'warning');
    setLoading(true);
    try {
        const res  = await fetch(API_URL, { method:'POST', body: JSON.stringify({ id:code, inv:localStorage.getItem('ba_inv_data'), hard:localStorage.getItem('ba_hard_count'), date:new Date().toLocaleDateString() }) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (data.success !== false) showToast('💾 저장 완료!', 'success');
        else showToast('❌ 저장 실패: 서버 오류', 'error');
    } catch (e) { showToast('❌ 저장 실패: 네트워크 오류', 'error'); console.error(e); }
    finally { setLoading(false); }
}

/* ━━━ 인벤토리 렌더링 ━━━━━━━━━━━━━━━━━━━━━ */
function drawInventory() {
    const root  = document.getElementById('inventory-ui');
    const saved = JSON.parse(localStorage.getItem('ba_inv_data') || '{}');
    const frag  = document.createDocumentFragment();

    // ── T1 장비 모음 (최상단, 설계도 불필요) ──
    const t1Group = document.createElement('div');
    t1Group.className = 'item-group';
    const t1Hdr = document.createElement('div');
    t1Hdr.className = 'item-group-header';
    t1Hdr.innerHTML = `<div class="item-group-dot"></div><span class="item-group-name">T1 장비 (공통)</span>`;
    t1Group.appendChild(t1Hdr);
    const t1Grid = document.createElement('div');
    t1Grid.className = 'item-grid';
    CATEGORY_ORDER.forEach(cat => {
        const k = `${cat}_T1`;
        const wrap = document.createElement('div');
        wrap.className = 'item-input';
        wrap.title = GLOBAL_RAW_DATA.find(i => i.category === cat && i.tier === 1).name_ko;
        const iconFile = iconFor(cat, 1);
        if (iconFile) {
            const img = document.createElement('img');
            img.src = `${BASE_IMG}/${iconFile}`;
            img.alt = 'T1'; img.className = 'item-icon'; img.loading = 'lazy';
            wrap.appendChild(img);
        }
        const lbl = document.createElement('label');
        lbl.textContent = CATEGORIES[cat]; lbl.htmlFor = k;
        const inp = document.createElement('input');
        inp.type = 'number'; inp.id = k; inp.min = '0'; inp.value = saved[k] || 0;
        inp.addEventListener('change', onInventoryChange);
        wrap.appendChild(lbl); wrap.appendChild(inp);
        t1Grid.appendChild(wrap);
    });
    t1Group.appendChild(t1Grid);
    frag.appendChild(t1Group);

    // ── T2~T10: 카테고리별 그룹 ──
    CATEGORY_ORDER.forEach(cat => {
        const group = document.createElement('div');
        group.className = 'item-group';

        const hdr = document.createElement('div');
        hdr.className = 'item-group-header';
        hdr.innerHTML = `<div class="item-group-dot"></div><span class="item-group-name">${CATEGORIES[cat]}</span>`;
        group.appendChild(hdr);

        const grid = document.createElement('div');
        grid.className = 'item-grid';
        for (const t of [2,3,4,5,6,7,8,9,10,0]) {
            const k = `${cat}_T${t}`;
            const wrap = document.createElement('div');
            wrap.className = 'item-input';
            const lbl = document.createElement('label');
            wrap.title = GLOBAL_RAW_DATA.find(i => i.category === cat && i.tier === t).name_ko;
            lbl.textContent = t ? `T${t}` : '만능'; lbl.htmlFor = k;
            const iconFile = iconFor(cat, t);
            if (iconFile) {
                const img = document.createElement('img');
                img.src = `${BASE_IMG}/${iconFile}`;
                img.alt = wrap.title; img.className = 'item-icon'; img.loading = 'lazy';
                wrap.appendChild(img);
            }
            const inp = document.createElement('input');
            inp.type = 'number'; inp.id = k; inp.min = '0'; inp.value = saved[k] || 0;
            inp.addEventListener('change', onInventoryChange);
            wrap.appendChild(lbl); wrap.appendChild(inp);
            grid.appendChild(wrap);
        }
        group.appendChild(grid);
        frag.appendChild(group);
    });
    root.innerHTML = '';
    root.appendChild(frag);
}

/* ━━━ 인벤토리 변경 (debounce) ━━━━━━━━━━━━ */
function onInventoryChange() {
    const data = JSON.parse(localStorage.getItem('ba_inv_data') || '{}');
    document.querySelectorAll('.item-input input').forEach(el => {
        data[el.id] = Math.max(parseInt(el.value) || 0, 0);
    });
    localStorage.setItem('ba_inv_data', JSON.stringify(data));
    clearTimeout(_invDebounceTimer);
    _invDebounceTimer = setTimeout(() => {
        document.getElementById('stale-notice').style.display = 'flex';
    }, 300);
}

/* ━━━ 배수 변경 ━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function getMultipliers() { return { mulN: _mulN, mulH: _mulH }; }
function onMulChange() {
    const selN = document.getElementById('mulNormal');
    const selH = document.getElementById('mulHard');
    if (selN) _mulN = parseInt(selN.value);
    if (selH) _mulH = parseInt(selH.value);
    runAnalysis();
}

/* ━━━ 배제 티어 렌더링 / 저장 ━━━━━━━━━━━━━ */
function drawTierExclude() {
    const wrap = document.getElementById('tierExcludeWrap');
    if (!wrap) return;
    const saved = JSON.parse(localStorage.getItem('ba_exclude_tiers') || '[]');
    wrap.innerHTML = '';
    for (let t = 1; t <= 10; t++) {
        const id  = `excT${t}`;
        const chk = document.createElement('input');
        chk.type = 'checkbox'; chk.id = id; chk.value = t;
        chk.checked = saved.includes(t);
        chk.addEventListener('change', saveTierExclude);

        const lbl = document.createElement('label');
        lbl.htmlFor = id;
        lbl.className = 'tier-exc-label';
        lbl.textContent = `T${t}`;

        const wrap2 = document.createElement('div');
        wrap2.className = 'tier-exc-item';
        wrap2.appendChild(chk);
        wrap2.appendChild(lbl);
        wrap.appendChild(wrap2);
    }
}

function saveTierExclude() {
    const excluded = Array.from(document.querySelectorAll('#tierExcludeWrap input:checked'))
        .map(el => parseInt(el.value));
    localStorage.setItem('ba_exclude_tiers', JSON.stringify(excluded));
    runAnalysis();
}

function getExcludedTiers() {
    return JSON.parse(localStorage.getItem('ba_exclude_tiers') || '[]');
}

/* ━━━ 분석 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function getInvCap() {
    const el = document.getElementById('invCap');
    const v  = el ? Math.max(0, parseInt(el.value) || 0) : 0;
    if (v > 0) localStorage.setItem('ba_inv_cap', String(v));
    else localStorage.removeItem('ba_inv_cap');
    return v;
}

function applyInvCap(raw, cap) {
    if (!cap) return raw;
    const capped = {};
    Object.entries(raw).forEach(([k, v]) => { capped[k] = Math.min(v, cap); });
    return capped;
}

// 일반 1개 대체 비용. https://bluearchive.wikiru.jp/?装備TierUP
const REPLACEMENT_COST = [0,1,2,3,5,7,10,15,20,30,50];
const MODE_HELP = {
    combined:'같은 종류에서 부족한 티어부터 만능 설계도로 보충해 계산합니다. 제외한 티어에는 배분하지 않습니다.',
    regular:'제외한 티어를 뺀 T1~T10 일반 장비와 설계도만 계산합니다.',
    universal:'만능 설계도 9종만 계산합니다. 티어 제외 설정은 적용되지 않습니다.'
};

// 같은 수량인 티어는 함께 채운다. 소수점은 추천용 기대값에만 사용한다.
function distributeStock(items, stock, budget) {
    const sorted = [...items].sort((a,b)=>stock[a.key]-stock[b.key]);
    let level = stock[sorted[0].key], cost = 0;
    for (const item of sorted) {
        const next = stock[item.key];
        const needed = (next-level)*cost;
        if (needed > budget) break;
        budget -= needed;
        level = next;
        cost += REPLACEMENT_COST[item.tier];
    }
    level += budget/cost;
    for (const item of items) stock[item.key] = Math.max(stock[item.key], level);
}

// 보유 만능과 임무 보상 만능을 각각 한 번만 배분하고 동일 티어의 기대량을 합산한다.
function combinedPlan(items, inventory) {
    const stock = {...inventory}, groups = new Map();
    const plan = items.map(item=>{
        const key = item.category+'_T'+item.tier;
        stock[key] ??= 0;
        const entry = {...item,key,byMission:new Map(item.mission_drops.map(d=>[d.mission,{...d}]))};
        if (!groups.has(item.category)) groups.set(item.category,[]);
        groups.get(item.category).push(entry);
        return entry;
    });
    for (const [category,group] of groups) {
        const token = category+'_T0';
        distributeStock(group,stock,stock[token]||0);
        const universal = GLOBAL_RAW_DATA.find(i=>i.category===category && i.tier===0);
        for (const reward of universal?.mission_drops || []) {
            const after = {...stock};
            distributeStock(group,after,reward.expected);
            for (const item of group) {
                const extra = after[item.key]-stock[item.key];
                if (extra<=0) continue;
                const d = item.byMission.get(reward.mission) || {mission:reward.mission,expected:0};
                d.expected += extra;
                item.byMission.set(d.mission,d);
            }
        }
    }
    return {stock,items:plan.map(i=>({...i,mission_drops:[...i.byMission.values()]}))};
}

function runAnalysis() {
    const rawInv   = JSON.parse(localStorage.getItem('ba_inv_data') || '{}');
    const cap      = getInvCap();
    const inv      = applyInvCap(rawInv, cap);
    const hData    = JSON.parse(localStorage.getItem('ba_hard_count') || '{}');
    const excluded = getExcludedTiers();
    const { mulN, mulH } = getMultipliers();
    document.getElementById('stale-notice').style.display = 'none';
    const area = document.getElementById('results-area');
    area.innerHTML = `<div style="text-align:center;padding:40px;color:var(--ba-text-sub);font-weight:700">⏳ 분석 중...</div>`;

    requestAnimationFrame(() => {
        const mode = document.getElementById('rankMode').value;
        const combined = mode === 'combined';
        document.getElementById('rankHelp').textContent = MODE_HELP[mode];
        document.getElementById('conversionHelp').hidden = !combined;
        document.getElementById('conversionRates').innerHTML = REPLACEMENT_COST.slice(1)
            .map((n,i)=>`<span><b>T${i+1}</b>${n}장</span>`).join('');
        document.querySelectorAll('#tierExcludeWrap input').forEach(el=>el.disabled=mode==='universal');
        const active = GLOBAL_RAW_DATA.filter(item => mode==='universal'
            ? item.tier===0 : item.tier>0 && !excluded.includes(item.tier));
        const {stock,items:filteredData} = combined ? combinedPlan(active,inv) : {stock:inv,items:active};
        const allCounts = filteredData.map(item => stock[item.category+'_T'+item.tier] || 0);
        const globalAvg  = allCounts.reduce((a,b) => a+b, 0) / (allCounts.length || 1);
        const globalMin  = allCounts.length ? Math.min(...allCounts) : 0;
        const globalMax  = allCounts.length ? Math.max(...allCounts) : 0;
        const globalRange= Math.max(globalMax - globalMin, 1);

        const areaScores = {};

        // 1차: 전체 아이템으로 구역 구조 생성 + 드롭 목록 구성 (표시용)
        GLOBAL_RAW_DATA.forEach(item => {
            const k = `${item.category}_T${item.tier}`;
            const count = rawInv[k] || 0;
            item.mission_drops.forEach(d => {
                const loc = d.mission;
                const isH = loc.includes('H');
                if (isH && (hData[loc] || 0) >= 3) return;
                if (!areaScores[loc]) areaScores[loc] = { drops:[], scoreDrops:[], isH, ap: isH?20:10, score:0, minCount:Infinity, maxTierOfMin:0, topItemInfo:'', scoreBreakdown:[] };
                if (!areaScores[loc].drops.some(x => x.id === k)) {
                    areaScores[loc].drops.push({ id:k, name:`${item.tier ? item.tier+'T ' : ''}${item.name_ko}`, expected:d.expected, label:d.label, m: isH?mulH:mulN, tier:item.tier, category:item.category, count });
                }
            });
        });

        // 2차: 배제 티어를 제외한 아이템만 점수 계산에 사용
        filteredData.forEach(item => {
            const k = `${item.category}_T${item.tier}`;
            const count = stock[k] || 0;
            item.mission_drops.forEach(d => {
                const loc = d.mission;
                const isH = loc.includes('H');
                if (!areaScores[loc]) return;
                if (!areaScores[loc].scoreDrops.some(x => x.id === k)) {
                    areaScores[loc].scoreDrops.push({ id:k, name:`${item.tier ? item.tier+'T ' : ''}${item.name_ko}`, expected:d.expected, label:d.label, m: isH?mulH:mulN, tier:item.tier, category:item.category, count });
                }
                if (count < areaScores[loc].minCount) { areaScores[loc].minCount = count; areaScores[loc].maxTierOfMin = item.tier; areaScores[loc].topItemInfo = `${item.tier ? item.tier+'T ' : ''}${item.name_ko} (${combined?'환산':'보유'} ${+count.toFixed(2)})`; }
                else if (count === areaScores[loc].minCount && item.tier > areaScores[loc].maxTierOfMin) { areaScores[loc].maxTierOfMin = item.tier; areaScores[loc].topItemInfo = `${item.tier ? item.tier+'T ' : ''}${item.name_ko} (${combined?'환산':'보유'} ${+count.toFixed(2)})`; }
            });
        });

        Object.entries(areaScores).forEach(([loc, info]) => {
            if (!info.scoreDrops.length) return; // 점수 계산 가능한 아이템 없으면 skip
            const scoreCounts = info.scoreDrops.map(d => d.count);
            const areaAvg = scoreCounts.reduce((a,b) => a+b, 0) / scoreCounts.length;
            const variance = scoreCounts.reduce((s,c) => s + Math.pow(c-areaAvg,2), 0) / scoreCounts.length;
            const stdDev = Math.sqrt(variance);
            const spreadPenalty = Math.min(stdDev / (globalRange*0.5+1), 0.5);
            let totalScore = 0;
            info.scoreDrops.forEach(drop => {
                const c = drop.count, t = drop.tier;
                const expQty = drop.expected * drop.m;
                const needRatio = 1 - (c-globalMin)/(globalRange+1);
                let overflowPenalty = 1.0;
                if (globalAvg > 0 && c > globalAvg*2.5) overflowPenalty = Math.max(1/(c/(globalAvg*2.5)), 0.05);
                const itemScore = needRatio * overflowPenalty * (1+Math.max(t-1,0)*0.15) * expQty * (10/info.ap);
                totalScore += itemScore;
                info.scoreBreakdown.push({ name:drop.name, count:c, needRatio:needRatio.toFixed(2), overflow:overflowPenalty.toFixed(2), itemScore:itemScore.toFixed(3) });
            });
            info.score = totalScore * (1-spreadPenalty);
            info.remainingHard = Math.max(3-(hData[loc]||0), 0);
            info._debug = {
                areaMin:Math.min(...scoreCounts), areaMax:Math.max(...scoreCounts),
                areaAvg:areaAvg.toFixed(1), stdDev:stdDev.toFixed(1),
                spreadPenalty:spreadPenalty.toFixed(2), rawScore:totalScore.toFixed(3), finalScore:info.score.toFixed(3)
            };
        });

        const allSorted = Object.entries(areaScores).filter(([,i]) => i.scoreDrops.length > 0).sort((a,b) => {
            if (Math.abs(b[1].score-a[1].score) > 0.0001) return b[1].score-a[1].score;
            if (a[1].minCount !== b[1].minCount) return a[1].minCount-b[1].minCount;
            return b[1].maxTierOfMin-a[1].maxTierOfMin;
        });

        _lastSortedArea = allSorted; _lastGlobalAvg = globalAvg; _lastHData = hData;
        renderResults(allSorted, globalAvg, hData, _activeFilter, mulN, mulH);
    });
}

/* ━━━ 필터 ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ */
function setFilter(mode) {
    _activeFilter = mode;
    document.querySelectorAll('.filter-btn').forEach(b => b.className = 'filter-btn');
    const btn = document.getElementById('filter-btn-' + mode);
    if (btn) btn.classList.add('active-' + mode);
    if (_lastSortedArea) renderResults(_lastSortedArea, _lastGlobalAvg, _lastHData, mode, _mulN, _mulH);
}

/* ━━━ 하드 초기화 ━━━━━━━━━━━━━━━━━━━━━━━━━ */
function resetHardCounts() {
    if (confirm('모든 하드 구역의 소탕 횟수를 0으로 초기화하시겠습니까?')) {
        localStorage.setItem('ba_hard_count', JSON.stringify({}));
        runAnalysis();
        showToast('🔄 하드 횟수 초기화 완료', 'info');
    }
}

/* ━━━ 결과 렌더링 ━━━━━━━━━━━━━━━━━━━━━━━━━ */
function renderResults(allSorted, globalAvg, hData, filterMode, mulN, mulH) {
    const combined = document.getElementById('rankMode').value==='combined';
    let filtered = allSorted;
    if (filterMode === 'hard') filtered = allSorted.filter(([,i]) => i.isH);
    else if (filterMode === 'norm') filtered = allSorted.filter(([,i]) => !i.isH);
    const top10 = filtered.slice(0, 10);

    const area = document.getElementById('results-area');
    const multiplierHtml = `
        <div class="multiplier-area">
            <div class="multiplier-controls">
                <div class="mul-group">
                    <span class="mul-label">🎁 노말 배수</span>
                    <select class="mul-select" id="mulNormal" onchange="onMulChange()">
                        <option value="1" ${mulN===1?'selected':''}>1배 (기본)</option>
                        <option value="2" ${mulN===2?'selected':''}>2배 이벤트</option>
                        <option value="3" ${mulN===3?'selected':''}>3배 이벤트</option>
                    </select>
                </div>
                <div class="mul-group">
                    <span class="mul-label">🎁 하드 배수</span>
                    <select class="mul-select" id="mulHard" onchange="onMulChange()">
                        <option value="1" ${mulH===1?'selected':''}>1배 (기본)</option>
                        <option value="2" ${mulH===2?'selected':''}>2배 이벤트</option>
                        <option value="3" ${mulH===3?'selected':''}>3배 이벤트</option>
                    </select>
                </div>
            </div>
            <div class="multiplier-note">ℹ️ 이벤트 배수는 드롭 <b>확률</b>이 아닌<br>드롭 <b>수량</b>이 늘어나는 이벤트입니다.</div>
        </div>`;

    const headerHtml = `
        <div class="results-header">
            <div class="results-title">
                <div class="section-title-bar" style="height:18px;"></div>
                📍 추천 파밍 구역 TOP 10
            </div>
            <span class="results-meta">${combined?'환산 평균':'평균 보유량'} ${globalAvg.toFixed(0)}개 기준</span>
        </div>
        <div class="filter-bar">
            <span class="filter-label">필터</span>
            <button id="filter-btn-all"  class="filter-btn ${filterMode==='all' ?'active-all' :''}" onclick="setFilter('all')">전체</button>
            <button id="filter-btn-norm" class="filter-btn ${filterMode==='norm'?'active-norm':''}" onclick="setFilter('norm')">🔵 노말</button>
            <button id="filter-btn-hard" class="filter-btn ${filterMode==='hard'?'active-hard':''}" onclick="setFilter('hard')">🔴 하드</button>
        </div>
        ${multiplierHtml}`;

    if (!top10.length) {
        area.innerHTML = headerHtml + `<div style="text-align:center;padding:40px;color:var(--ba-text-sub);font-weight:700">해당 조건에 맞는 추천 구역이 없습니다.</div>`;
        return;
    }

    const cardParts = top10.map(([loc, info]) => {
        const sortedDrops = [...info.drops].sort((a,b) => {
            if (a.tier !== b.tier) return b.tier - a.tier;
            return CATEGORY_ORDER.indexOf(b.category) - CATEGORY_ORDER.indexOf(a.category);
        });

        const itemListHtml = sortedDrops.map(u => {
            const scored = info.scoreDrops.find(d=>d.id===u.id);
            const isOverflow = scored && globalAvg>0 && scored.count>globalAvg*2.5;
            const overflowTag = isOverflow ? `<span class="overflow-tag">⚠️ 과잉</span>` : '';
            const rowStyle    = isOverflow ? 'opacity:0.5;' : '';
            const qtyInfo     = u.m > 1 ? `<span class="qty-badge">${u.m}배 이벤트</span>` : '';
            return `<div class="farm-row" style="${rowStyle}">
                <div class="item-name-area">
                    <div class="item-name-row">
                        <span class="item-name">${u.name}</span>
                        ${overflowTag}
                        <span class="item-qty">(보유 ${u.count})</span>
                        ${qtyInfo}
                    </div>
                    <span class="drop-rate">${u.label} · 평균 ${+(u.expected*u.m).toFixed(4)}개</span>
                </div>
            </div>`;
        }).join('');

        const usedNow = hData[loc] || 0;
        const remaining = 3 - usedNow;
        const hardRemainInfo = info.isH
            ? `<div class="hard-remain-badge">🎫 오늘 남은 소탕: <b>${remaining}회</b></div>`
            : '';

        const d = info._debug;
        const apEff = info.score.toFixed(2);
        return `<div class="rec-card">
            <div class="rec-header ${info.isH ? 'is-hard' : 'is-norm'}">
                <div class="rec-header-left">
                    <span class="rec-title">${loc}</span>
                    <span class="rec-ap-tag">${info.ap}AP</span>
                    <span class="ap-eff-tag">10AP당 ${apEff}</span>
                </div>
                <div class="rec-header-right">
                    <span class="score-tag">1회 점수 ${(info.score*info.ap/10).toFixed(2)}</span>
                    <span class="badge ${info.isH?'badge-h':'badge-n'}">${info.isH?'HARD':'NORMAL'}</span>
                </div>
            </div>
            <div class="rec-body">
                ${hardRemainInfo}
                ${itemListHtml}
                <button class="btn-commit" onclick="openModalForCard('${loc}', ${info.isH})">📦 수량 입력 & 반영</button>
            </div>
            <div class="analysis-report">
                💡 <b>분석:</b>
                ${combined?'환산 기준 · ':''}최솟값 <b>${+info.minCount.toFixed(2)}개</b> · 구역평균 <b>${d.areaAvg}개</b> · 편차 <b>±${d.stdDev}</b> · 편차패널티 <b>${(d.spreadPenalty*100).toFixed(0)}%</b> · AP효율점수 <b>${Number(d.finalScore).toFixed(2)}</b>
                &nbsp;|&nbsp; 핵심: <b>${info.topItemInfo}</b>
            </div>
        </div>`;
    });

    area.innerHTML = headerHtml + cardParts.join('');
}

/* ━━━ 모달: 열기 ━━━━━━━━━━━━━━━━━━━━━━━━━ */
function openModalForCard(loc, isH) {
    if (!_lastSortedArea) return;
    const found = _lastSortedArea.find(([l]) => l === loc);
    if (!found) { showToast('❌ 구역 정보를 찾을 수 없습니다.', 'error'); return; }

    const hData = JSON.parse(localStorage.getItem('ba_hard_count') || '{}');
    const areaInfo = found[1];
    const drops = areaInfo.drops;
    const remainingHard = isH ? Math.max(3-(hData[loc]||0), 0) : 0;
    activeModalInfo = { loc, isH, drops, remainingHard, currentHardUsed: hData[loc]||0 };

    document.getElementById('modalTitle').textContent = `${loc} 수량 입력`;
    const modalBody = document.getElementById('modalBody');
    const frag = document.createDocumentFragment();

    [...drops].sort((a,b) => {
        if (a.tier !== b.tier) return b.tier-a.tier;
        return CATEGORY_ORDER.indexOf(b.category) - CATEGORY_ORDER.indexOf(a.category);
    }).forEach(drop => {
        const cc = drop.count;
        const row = document.createElement('div'); row.className = 'modal-item-row';
        const nd  = document.createElement('div'); nd.className = 'modal-item-name';
        // 아이콘 이미지
        const modalIconFile = iconFor(drop.category, drop.tier);
        if (modalIconFile) {
            const mimg = document.createElement('img');
            mimg.src = `${BASE_IMG}/${modalIconFile}`;
            mimg.alt = drop.name; mimg.className = 'modal-item-icon'; mimg.loading = 'lazy';
            nd.appendChild(mimg);
        }
        const ndText = document.createElement('div');
        ndText.innerHTML = `<span>${drop.name}</span><small>${drop.label} ${drop.m>1?`(x${drop.m}배)`:''} · 보유: ${cc}개</small>`;
        nd.appendChild(ndText);
        const inp = document.createElement('input');
        inp.type='number'; inp.className='modal-item-input'; inp.value='0'; inp.min='0';
        inp.setAttribute('data-item-id', drop.id);
        const fin = document.createElement('span'); fin.className='modal-item-final'; fin.textContent=`→ ${cc}개`;
        inp.addEventListener('input', () => { fin.textContent = `→ ${cc + Math.max(parseInt(inp.value)||0,0)}개`; });
        row.appendChild(nd); row.appendChild(inp); row.appendChild(fin);
        frag.appendChild(row);
    });

    if (isH) {
        const hd = document.createElement('div'); hd.className = 'hard-selector-modal';
        if (remainingHard > 0) {
            hd.innerHTML = `<span>🔁 소탕 횟수 (남은 ${remainingHard}회)</span>
                <select id="modalHardTimes">${Array.from({length:remainingHard},(_,i)=>`<option value="${i+1}" ${i+1===remainingHard?'selected':''}>${i+1}회</option>`).join('')}</select>`;
        } else {
            hd.style.background = '#FEE2E2'; hd.style.borderColor = '#F5B8BE';
            hd.textContent = '⚠️ 오늘 하드 소탕 횟수를 모두 사용했습니다.';
        }
        frag.appendChild(hd);
    }

    modalBody.innerHTML = ''; modalBody.appendChild(frag);
    document.getElementById('quantityModal').classList.add('active');
}

/* ━━━ 모달: 닫기 ━━━━━━━━━━━━━━━━━━━━━━━━━ */
function closeModal() {
    document.getElementById('quantityModal').classList.remove('active');
    activeModalInfo = null;
}

/* ━━━ 모달: 반영 ━━━━━━━━━━━━━━━━━━━━━━━━━ */
function confirmModal() {
    if (!activeModalInfo) return;
    const { loc, isH, remainingHard } = activeModalInfo;
    const inv = JSON.parse(localStorage.getItem('ba_inv_data') || '{}');
    document.querySelectorAll('#modalBody .modal-item-input').forEach(inp => {
        const addQty = Math.max(parseInt(inp.value)||0, 0);
        if (addQty > 0) inv[inp.getAttribute('data-item-id')] = (inv[inp.getAttribute('data-item-id')]||0) + addQty;
    });
    const hData = JSON.parse(localStorage.getItem('ba_hard_count') || '{}');
    if (isH && remainingHard > 0) {
        const ts = document.getElementById('modalHardTimes');
        if (ts) hData[loc] = (hData[loc]||0) + parseInt(ts.value);
    }
    localStorage.setItem('ba_inv_data', JSON.stringify(inv));
    localStorage.setItem('ba_hard_count', JSON.stringify(hData));
    Object.entries(inv).forEach(([k,v]) => { const el = document.getElementById(k); if (el) el.value = v; });
    closeModal(); runAnalysis();
    showToast('✅ 반영 완료! 분석 결과가 갱신되었습니다.', 'success');
}

function scRenderResults(items) {
    const el = document.getElementById('sc-result');
    if (!items.length) {
        el.innerHTML = `<div style="text-align:center;padding:20px;color:var(--ba-red);font-weight:700;line-height:2">
            ⚠️ 일치하는 장비가 없습니다.<br>
            <span style="color:var(--ba-text-sub);font-size:12px;font-weight:600">
              장비 목록 화면인지 확인하고, 전체 화면으로 다시 스캔하세요.
            </span></div>`;
        el.style.display = 'block';
        return;
    }

    const rowsHtml = items.map((item, idx) => `
      <tr style="border-bottom:1px solid var(--ba-paper2)">
        <td style="padding:6px 8px;width:58px">
          <img src="${item.thumb}" style="width:50px;height:50px;object-fit:cover;border-radius:7px;border:1.5px solid var(--ba-border);display:block">
        </td>
        <td style="padding:6px 8px">
          <label class="scan-match">
            <input type="checkbox" data-sc-idx="${idx}" value="${item.key}" ${item.qty && !item.duplicate && (!item.review || item.estimated || item.key.endsWith('_T0')) ? 'checked' : ''}>
            <span data-scan-name></span></label>
        </td>
        <td style="padding:6px 8px;width:90px">
          <input type="number" min="0" value="${item.qty}" data-estimated="${!!item.estimated}" data-sc-qty="${idx}"
            style="width:82px;padding:6px 8px;border:1.5px solid var(--ba-border);border-radius:8px;font-weight:800;font-size:13px;text-align:center;font-family:'Rajdhani',sans-serif;color:var(--ba-sky-dk);outline:none">
        </td>
      </tr>`).join('');

    el.innerHTML = `
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap">
        <span style="font-size:13px;font-weight:800;color:var(--ba-navy)">📋 인식 결과</span>
        <span style="font-size:12px;color:var(--ba-text-sub);font-weight:600">${items.length}개 항목 · 수량을 확인하고 반영할 장비만 체크하세요</span>
      </div>
      <div style="border:1.5px solid var(--ba-border);border-radius:12px;overflow:hidden;margin-bottom:12px">
        <table style="width:100%;border-collapse:collapse">
          <thead style="background:var(--ba-paper2)">
            <tr>
              <th style="padding:7px 8px;text-align:left;font-size:11px;color:var(--ba-text-sub);font-weight:700">화면</th>
              <th style="padding:7px 8px;text-align:left;font-size:11px;color:var(--ba-text-sub);font-weight:700">인식 장비</th>
              <th style="padding:7px 8px;text-align:left;font-size:11px;color:var(--ba-text-sub);font-weight:700">수량</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      <button class="ba-btn ba-btn-primary" style="width:100%;padding:13px;border-radius:12px" onclick="scApply()">
        ✅ 체크한 장비만 반영
      </button>`;
    el.style.display = 'block';
    el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

/* ━━━ iframe 높이 자동 전달 ━━━━━━━━━━━━━━━━━ */
(function() {
    function sendHeight() {
        window.parent.postMessage({ type: 'resize', height: document.body.scrollHeight }, '*');
    }
    const ro = new ResizeObserver(sendHeight);
    ro.observe(document.body);
    sendHeight();
})();
