export const UI = {
    get: (id) => document.getElementById(id),
    
    showLoader: (text, subtext = '') => {
        const el = document.getElementById('loading-overlay');
        if (el) {
            el.classList.remove('hidden');
            const txtEl = document.getElementById('loading-text');
            if(txtEl) txtEl.textContent = text;
        }
    },
    
    hideLoader: () => {
        const el = document.getElementById('loading-overlay');
        if (el) el.classList.add('hidden');
    },

    toggleView: (viewName) => {
        document.querySelectorAll('.tab-pane').forEach(el => el.classList.add('hidden'));
        const target = document.getElementById(`content-${viewName}`);
        if (target) target.classList.remove('hidden');
        
        document.querySelectorAll('.tab-button').forEach(btn => {
            if(btn.dataset.tab === viewName) btn.classList.add('active');
            else btn.classList.remove('active');
        });
    },

    populateSelect: (elementId, options, valueKey = null, textKey = null) => {
        const select = document.getElementById(elementId);
        if(!select) return;
        select.innerHTML = '';
        options.forEach(opt => {
            const val = valueKey ? opt[valueKey] : opt;
            const text = textKey ? opt[textKey] : opt;
            const el = document.createElement('option');
            el.value = val;
            el.textContent = text;
            select.appendChild(el);
        });
    },

    log: (msg, type = 'info') => {
        const box = document.getElementById('debug-console');
        const content = document.getElementById('log-content');
        
        if (box && content) {
            box.classList.remove('hidden');
            const line = document.createElement('div');
            const time = new Date().toLocaleTimeString();
            
            if (type === 'error') line.className = 'text-red-400 font-bold';
            else if (type === 'success') line.className = 'text-green-300';
            else line.className = 'text-gray-300';

            const timeSpan = document.createElement('span');
            timeSpan.className = "opacity-50 mr-2";
            timeSpan.textContent = `[${time}] `;
            
            const msgSpan = document.createElement('span');
            msgSpan.textContent = msg;

            line.appendChild(timeSpan);
            line.appendChild(msgSpan);
            content.appendChild(line);
            
            box.scrollTop = box.scrollHeight;
        }
        console.log(`[${type.toUpperCase()}] ${msg}`);
    },

    sanitize: (str) => {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    },

    initResizer: (resizerId, prevId, nextId, direction, onResizeCallback) => {
        const resizer = document.getElementById(resizerId);
        const prevEl = document.getElementById(prevId);
        const nextEl = document.getElementById(nextId);

        if (!resizer || !prevEl) return;

        const parent = resizer.parentNode;
        let startPos = 0;
        let startSize = 0;

        const onMouseDown = (e) => {
            startPos = direction === 'horizontal' ? e.clientY : e.clientX;
            startSize = direction === 'horizontal' ? prevEl.getBoundingClientRect().height : prevEl.getBoundingClientRect().width;

            document.addEventListener('mousemove', onMouseMove);
            document.addEventListener('mouseup', onMouseUp);
            resizer.classList.add('active');
            document.body.style.cursor = direction === 'horizontal' ? 'row-resize' : 'col-resize';
            document.body.style.userSelect = 'none';
        };

        const onMouseMove = (e) => {
            const currentPos = direction === 'horizontal' ? e.clientY : e.clientX;
            const delta = currentPos - startPos;
            const parentSize = direction === 'horizontal' ? parent.getBoundingClientRect().height : parent.getBoundingClientRect().width;
            
            const newSizePercent = ((startSize + delta) * 100) / parentSize;
            
            if (newSizePercent > 10 && newSizePercent < 90) {
                if (direction === 'horizontal') prevEl.style.height = `${newSizePercent}%`;
                else prevEl.style.width = `${newSizePercent}%`;
            }
        };

        const onMouseUp = () => {
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
            resizer.classList.remove('active');
            document.body.style.removeProperty('cursor');
            document.body.style.removeProperty('user-select');
            if (onResizeCallback) onResizeCallback();
        };

        resizer.addEventListener('mousedown', onMouseDown);
    },

    renderTable: (data, activeStations) => {
        const thead = document.getElementById('data-table-head');
        const tbody = document.getElementById('data-table-body');
        if(!thead || !tbody) return;
        
        const headers = ['DateTime', ...activeStations.map(s => s.StationName)];
        thead.innerHTML = `<tr>${headers.map(h => `<th class="px-4 py-2 text-left text-xs font-medium text-gray-500 uppercase bg-gray-50 sticky top-0 border-b z-10">${h}</th>`).join('')}</tr>`;

        // Only show top 50 rows for performance
        const sortedData = [...data].sort((a, b) => b.dt - a.dt).slice(0, 50);
        
        const rows = sortedData.map(row => {
            let tds = `<td class="px-4 py-2 whitespace-nowrap text-gray-900 font-medium border-b border-gray-100">${new Date(row.key).toLocaleString()}</td>`;
            activeStations.forEach(s => {
                const val = row[`WL_${s.StationID}`];
                tds += `<td class="px-4 py-2 whitespace-nowrap text-gray-500 border-b border-gray-100">${val != null ? val.toFixed(2) : '-'}</td>`;
            });
            return `<tr class="hover:bg-blue-50 transition-colors">${tds}</tr>`;
        }).join('');
        
        tbody.innerHTML = rows;
    },

    updateStatsCard: (elementPrefix, stats, warnLvl, dangerLvl) => {
        if(!stats) return;
        
        const currentEl = document.getElementById(`${elementPrefix}-current`);
        if(currentEl) currentEl.textContent = `${stats.current.toFixed(2)} m`;

        const dateEl = document.getElementById(`${elementPrefix}-date`);
        if(dateEl) dateEl.textContent = new Date(stats.date).toLocaleString();
        
        if(stats.change !== undefined) {
            const color = stats.change > 0 ? 'text-blue-600' : 'text-green-600';
            const arrow = stats.change > 0 ? '▲' : '▼';
            const changeEl = document.getElementById(`${elementPrefix}-change`);
            if(changeEl) changeEl.innerHTML = `<span class="${color}">${arrow} ${Math.abs(stats.change).toFixed(2)} m</span>`;
        }
        
        // Trend for dry season
        if(stats.trend !== undefined) { 
             // Handle custom trend logic if passed via stats object in future
        }

        if(stats.warnGap !== null) {
            const color = stats.warnGap < 0 ? 'text-red-600' : 'text-gray-700';
            const warnGapEl = document.getElementById(`${elementPrefix}-warn-gap`);
            if(warnGapEl) warnGapEl.innerHTML = `<span class="${color}">${stats.warnGap < 0 ? '+' : ''}${Math.abs(stats.warnGap).toFixed(2)} m</span>`;
            
            const warnLvlEl = document.getElementById(`${elementPrefix}-warn-level`);
            if(warnLvlEl) warnLvlEl.textContent = `Threshold: ${warnLvl ? warnLvl.toFixed(2) : '--'} m`;
        }

        if(stats.dangerGap !== null) {
            const color = stats.dangerGap < 0 ? 'text-red-600' : 'text-gray-700';
            const dangerGapEl = document.getElementById(`${elementPrefix}-danger-gap`);
            if(dangerGapEl) dangerGapEl.innerHTML = `<span class="${color}">${stats.dangerGap < 0 ? '+' : ''}${Math.abs(stats.dangerGap).toFixed(2)} m</span>`;
            
            const dangerLvlEl = document.getElementById(`${elementPrefix}-danger-level`);
            if(dangerLvlEl) dangerLvlEl.textContent = `Threshold: ${dangerLvl ? dangerLvl.toFixed(2) : '--'} m`;
        }
    }
};