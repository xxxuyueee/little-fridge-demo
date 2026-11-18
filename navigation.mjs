// Shared hand-drawn SVG geometry. Labels follow Jian's approved copy.
export const NAV_ICONS={
 fridge:'<rect x="5" y="1" width="14" height="22" rx="3.5"/><path d="M5 10h14M8 5v2m0 7v4"/>',
 table:'<ellipse cx="12" cy="6" rx="4.5" ry="1.8"/><rect x="2" y="8" width="20" height="4" rx="2"/><path d="M5 12v9m14-9v9"/>',
 corner:'<path d="M5 12V9a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v3M5 18v3m14-3v3"/><path d="M5 12a2 2 0 0 0-4 0v4a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2v-4a2 2 0 0 0-4 0v2H5Z"/><path d="M12 7v7"/>',
 todo:'<rect x="4" y="2" width="16" height="20" rx="3"/><path d="m7 8 1.5 1.5L11 7m2 1h4M7 14h3m3 0h4M7 18h10"/>',
 album:'<path d="M5 18H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v1"/><rect x="6" y="6" width="16" height="16" rx="2.5"/><circle cx="17" cy="10.5" r="1.2"/><path d="m7 18 4-5 4 4 2-2 4 5"/>',
 cycle:'<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M7 2v4m10-4v4M3 9h18M12 11c-1 1.6-3 3.5-3 5a3 3 0 0 0 6 0c0-1.5-2-3.4-3-5Z"/>',
 bell:'<path d="M5 17c1.5-2 1.5-3.2 1.5-6a5.5 5.5 0 0 1 11 0c0 2.8 0 4 1.5 6H5Zm5 3a2.2 2.2 0 0 0 4 0M12 3V1.5"/>',
 tools:'<rect x="2" y="7" width="20" height="15" rx="3"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M2 13h7m6 0h7"/><rect x="9" y="11" width="6" height="4" rx="1"/>',
 taste:'<circle cx="15" cy="13" r="6.5"/><path d="M3 3v6a2 2 0 0 0 4 0V3M5 3v18m7-13a5 5 0 0 1 6 1"/>',
 draw:'<path d="m14 5 5-3 3 3-3 5-7 7-5-5 7-7Z"/><path d="m14 5 5 5M7 12c-5 0-1 7-5 9 5 1 9-2 9-5"/>',
 touch:'<rect x="7" y="2" width="10" height="20" rx="3"/><path d="M11 18h2M3.5 8a7 7 0 0 0 0 8m17-8a7 7 0 0 1 0 8"/>'
};
export const NAV_ITEMS=[{key:'fridge',label:'冰箱',href:'/'},{key:'table',label:'餐桌',href:'/table/'},{key:'corner',label:'涧的角落',href:'/corner/'},{key:'todo',label:'清单',href:'/todo/'},{key:'bell',label:'门铃与提醒',href:'/notifications/'}];
export const TOOL_ITEMS=[{key:'taste',label:'餐桌试吃',href:'/taste-lab/'},{key:'draw',label:'图案试画',href:'/svg-lab/'},{key:'touch',label:'触感测试',href:'/haptics/'}];
export const FUTURE_ITEMS=[{key:'album',label:'相册'},{key:'cycle',label:'周期'}];
export function navIcon(key){return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${NAV_ICONS[key]}</svg>`;}
export function renderHouseNav(active){const link=item=>`<a class="house-entry${active===item.key?' is-current':''}" href="${item.href}"${active===item.key?' aria-current="page"':''}>${navIcon(item.key)}<span>${item.label}</span></a>`;
 return `<!-- house-nav:start --><nav class="house-nav" aria-label="家里的位置"><div class="house-nav-grid">${NAV_ITEMS.map(link).join('')}<details class="house-tools${TOOL_ITEMS.some(i=>i.key===active)?' is-current':''}"><summary class="house-entry">${navIcon('tools')}<span>工具间</span></summary><div class="house-tools-panel">${TOOL_ITEMS.map(link).join('')}</div></details></div></nav><!-- house-nav:end -->`;}

export const PAGE_BRANDS={
 fridge:{name:'little fridge',label:'冰箱'},
 table:{name:'little table',label:'餐桌'},
 corner:{name:'little corner',label:'涧的角落'},
 todo:{name:'little list',label:'清单'},
 bell:{name:'little bell',label:'门铃与提醒'},
 taste:{name:'little taste',label:'餐桌试吃'},
 draw:{name:'little studio',label:'图案试画'},
 touch:{name:'little touch',label:'触感测试'}
};
export function renderHouseHeader(active='fridge',actions=''){
 const brand=PAGE_BRANDS[active]||PAGE_BRANDS.fridge;
 const icon=active==='fridge'?'<svg viewBox="0 0 24 30" aria-hidden="true" focusable="false"><rect x="3" y="1" width="18" height="27" rx="5"/><path d="M3 11h18M7 6v2m0 8v5"/></svg>':navIcon(active);
 return `<header class="house-header" data-page-brand="${active}"><div class="house-header-inner"><a class="house-brand" href="/" aria-label="${brand.label}，回到小冰箱">${icon}<span class="house-brand-name">${brand.name}<span class="house-brand-dot">.</span></span></a>${actions}</div></header>`;
}
