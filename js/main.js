import { db } from './db.js';
import { UI } from './ui.js';
import { MapManager } from './map.js';
import { ChartManager } from './charts.js';
import { Editor } from './editor.js';
import { Report } from './report.js';
import { Help } from './help.js';
import { Forecast } from './forecast.js';
import { Analysis } from './services/analysis.js';
import { IO } from './services/io.js';

// Global State
window.STATE = { metadata: [], timeSeries: [], worker: null, climatologyCache: new Map() };

// --- INITIALIZATION ---
document.addEventListener('DOMContentLoaded', async () => {
    UI.log("App Initializing...");
    
    if (window.Worker) {
        window.STATE.worker = new Worker('js/worker.js');
        UI.log("Background Worker started.", "success");
    } else UI.log("Web Workers not supported!", "error");

    try {
        await db.open();
        window.STATE.metadata = await db.getMetadata();
        
        if (window.STATE.metadata && window.STATE.metadata.length > 0) {
            await loadApp();
        } else {
            UI.get('welcome-message').classList.remove('hidden');
            UI.log("No metadata found. Please upload.");
        }
        
        Report.init();
        Help.init();
        bindEventListeners();
        
    } catch (e) {
        UI.log(`INIT ERROR: ${e.message}`, "error");
        UI.get('dashboard-content').classList.remove('hidden');
        UI.get('filters-card').classList.remove('hidden');
    }
});

async function loadApp() {
    UI.get('welcome-message').classList.add('hidden');
    UI.get('dashboard-content').classList.remove('hidden');
    UI.get('filters-card').classList.remove('hidden');

    window.STATE.timeSeries = await db.getAllTimeSeries();
    
    MapManager.init('map');
    MapManager.updateMarkers(window.STATE.metadata);
    Editor.init(window.STATE.metadata, window.STATE.timeSeries);
    Forecast.init();
    
    populateFilters();
    updateDashboard();
    
    UI.initResizer('vert-resizer', 'map-pane', 'chart-pane', 'vertical', 
        () => { MapManager.init('map'); Plotly.Plots.resize('overview-chart'); });
    UI.initResizer('horiz-resizer', 'overview-top-pane', 'overview-bottom-pane', 'horizontal', 
        () => { MapManager.init('map'); Plotly.Plots.resize('overview-chart'); });
}

// --- EVENT LISTENERS ---
function bindEventListeners() {
    document.querySelectorAll('.tab-button').forEach(btn => {
        btn.addEventListener('click', (e) => {
            UI.toggleView(e.target.dataset.tab);
            updateDashboard();
            setTimeout(() => { MapManager.init('map'); Plotly.Plots.resize('overview-chart'); }, 100);
        });
    });

    const wmoClose = document.getElementById('wmo-modal-close-btn');
    if(wmoClose) wmoClose.addEventListener('click', () => document.getElementById('wmo-modal').classList.add('hidden'));
    
    const debugClose = document.getElementById('debug-console-close-btn');
    if(debugClose) debugClose.addEventListener('click', () => document.getElementById('debug-console').classList.add('hidden'));

    // Global Filters -> Refresh Lists
    ['region-filter', 'river-filter'].forEach(id => {
        const el = UI.get(id);
        if(el) el.addEventListener('change', () => {
            const active = getActiveStations();
            updateStationLists(active);
            updateDashboard();
        });
    });

    // Station Filter -> Dashboard only
    const stationFilter = UI.get('station-filter');
    if(stationFilter) stationFilter.addEventListener('change', () => {
        // Sync the individual and dry season selects with station filter
        syncStationSelects();
        updateDashboard();
    });
    
    // Station Selectors
    ['individual-station-select', 'dry-station-select'].forEach(id => {
        const el = UI.get(id); if(el) el.addEventListener('change', updateDashboard);
    });

    // Chart Options
    ['chart-mode-select', 'comparison-years', 'toggle-warn', 'toggle-danger', 
     'toggle-stats-minmax', 'toggle-stats-avg', 'toggle-current-year',
     'dry-years-select', 'dry-toggle-warn', 'dry-toggle-danger'].forEach(id => {
        const el = UI.get(id); if(el) el.addEventListener('change', updateDashboard);
    });

    UI.get('update-db-btn').addEventListener('click', async () => {
        const meta = UI.get('metadata-uploader').files[0];
        const data = UI.get('file-uploader').files;
        if (!meta && data.length === 0) return alert("Select files.");
        try {
            await IO.handleBulkImport(meta, data, window.STATE.worker);
            UI.log("Import Success. Reloading...", "success");
            setTimeout(() => location.reload(), 1000);
        } catch(e) { UI.log(e.message, "error"); UI.hideLoader(); }
    });

    UI.get('update-individual-btn').addEventListener('click', async () => {
        const id = UI.get('update-individual-select').value;
        const file = UI.get('individual-uploader').files[0];
        if(!id || !file) return alert("Missing inputs");
        UI.showLoader("Merging...");
        try {
            await IO.handleSingleMerge(id, file);
            UI.log("Merge Success. Reloading...", "success");
            setTimeout(() => location.reload(), 1000);
        } catch(e) { UI.log(e.message, "error"); UI.hideLoader(); }
    });

    UI.get('export-db-btn').addEventListener('click', () => {
        const interval = UI.get('export-interval-select').value;
        IO.exportDatabase(window.STATE.timeSeries, window.STATE.metadata, interval);
    });

    const editorExportFullBtn = document.getElementById('editor-export-full-btn');
    if (editorExportFullBtn) {
        editorExportFullBtn.addEventListener('click', () => {
            const interval = document.getElementById('editor-export-interval').value;
            IO.exportDatabase(window.STATE.timeSeries, window.STATE.metadata, interval);
        });
    }
    
    UI.get('clear-db-btn').addEventListener('click', async () => {
        if(confirm('Reset Database?')) { await db.clear(); location.reload(); }
    });
}

// --- SYNC STATION SELECTS ---
function syncStationSelects() {
    const stationFilter = UI.get('station-filter');
    const individualSelect = UI.get('individual-station-select');
    const drySelect = UI.get('dry-station-select');
    
    if (stationFilter && stationFilter.selectedOptions.length > 0) {
        const firstSelectedStation = stationFilter.selectedOptions[0].value;
        
        // Sync individual station select
        if (individualSelect && individualSelect.querySelector(`option[value="${firstSelectedStation}"]`)) {
            individualSelect.value = firstSelectedStation;
        }
        
        // Sync dry season select
        if (drySelect && drySelect.querySelector(`option[value="${firstSelectedStation}"]`)) {
            drySelect.value = firstSelectedStation;
        }
    }
}

// --- CORE LOGIC ---
function getActiveStations() {
    const select = UI.get('station-filter');
    if (select && select.selectedOptions.length > 0) {
        return window.STATE.metadata.filter(s => 
            Array.from(select.selectedOptions).map(o=>o.value).includes(s.StationID));
    }
    const region = UI.get('region-filter').value;
    const river = UI.get('river-filter').value;
    return window.STATE.metadata.filter(s => 
        (region === 'All' || s.Region === region) && (river === 'All' || s.river === river));
}

function populateFilters() {
    const meta = window.STATE.metadata;
    if(!meta) return;

    const regions = ['All', ...new Set(meta.map(s => s.Region).filter(Boolean))];
    const rivers = ['All', ...new Set(meta.map(s => s.river).filter(Boolean))];
    
    UI.populateSelect('region-filter', regions);
    UI.populateSelect('river-filter', rivers);
    UI.populateSelect('update-individual-select', meta, 'StationID', 'StationName');
    
    const reportRiver = UI.get('report-river-select');
    if(reportRiver) {
        reportRiver.innerHTML = '<option value="All">All Rivers</option>';
        rivers.forEach(r => {
            const el = document.createElement('option'); el.value = r; el.textContent = r;
            reportRiver.appendChild(el);
        });
    }

    if (window.STATE.timeSeries.length > 0) {
        const years = [...new Set(window.STATE.timeSeries.map(d => new Date(d.key).getFullYear()))].sort((a,b) => b-a);
        UI.populateSelect('comparison-years', years);
        UI.populateSelect('dry-years-select', years);
    }
    
    const active = getActiveStations();
    updateStationLists(active);
}

function updateStationLists(activeStations) {
    UI.populateSelect('station-filter', activeStations, 'StationID', 'StationName');
    UI.populateSelect('individual-station-select', activeStations, 'StationID', 'StationName');
    UI.populateSelect('dry-station-select', activeStations, 'StationID', 'StationName');
    UI.populateSelect('editor-station-select', activeStations, 'StationID', 'StationName');
}

function updateDashboard() {
    const activeTabBtn = document.querySelector('.tab-button.active');
    const activeTab = activeTabBtn ? activeTabBtn.dataset.tab : 'overview';
    const activeStations = getActiveStations();
    
    MapManager.updateMarkers(activeStations);

    if (activeTab === 'overview') {
        ChartManager.renderOverview('overview-chart', window.STATE.timeSeries, activeStations);
        UI.renderTable(window.STATE.timeSeries, activeStations);
    
    } else if (activeTab === 'by-river') {
        ChartManager.renderRiverCharts('river-charts-container', window.STATE.timeSeries, activeStations);
    
    } else if (activeTab === 'individual') {
        const stationId = UI.get('individual-station-select').value;
        const station = window.STATE.metadata.find(s => s.StationID === stationId);
        
        if (station && stationId) {
            // 1. Handle Mode UI
            const mode = UI.get('chart-mode-select').value;
            const yearSelect = document.getElementById('year-selector-container');
            if(yearSelect) {
                if(mode === 'seasonal') yearSelect.classList.remove('hidden');
                else yearSelect.classList.add('hidden');
            }

            // 2. Calculate Stats
            try {
                const warnLevel = station.Warn != null && !isNaN(station.Warn) ? parseFloat(station.Warn) : null;
                const dangerLevel = station.Danger != null && !isNaN(station.Danger) ? parseFloat(station.Danger) : null;
                
                const stats = Analysis.calculateFloodStats(window.STATE.timeSeries, stationId, warnLevel, dangerLevel);
                const clim = mode === 'seasonal' ? Analysis.calculateClimatology(window.STATE.timeSeries, stationId) : null;
                
                UI.updateStatsCard('stat', stats, warnLevel, dangerLevel);
                
                ChartManager.renderIndividual('individual-chart', window.STATE.timeSeries, stationId, station.StationName, {
                    showWarn: UI.get('toggle-warn').checked,
                    showDanger: UI.get('toggle-danger').checked,
                    warnLvl: warnLevel, 
                    dangerLvl: dangerLevel,
                    mode: mode,
                    climatology: clim,
                    showMinMax: UI.get('toggle-stats-minmax').checked,
                    showAvg: UI.get('toggle-stats-avg').checked,
                    showCurrentYear: UI.get('toggle-current-year').checked,
                    selectedYears: Array.from(UI.get('comparison-years').selectedOptions).map(o=>o.value)
                });
            } catch(e) {
                console.error("Error rendering detail chart:", e);
                console.error("Station ID:", stationId);
                console.error("Station:", station);
                const chartEl = document.getElementById('individual-chart');
                if(chartEl) {
                    chartEl.innerHTML = `<div class="flex flex-col items-center justify-center h-full text-red-400">
                        <div class="text-xl mb-2">⚠️ Calculation Error</div>
                        <div class="text-sm text-gray-500">${e.message}</div>
                        <div class="text-xs text-gray-400 mt-2">Check console for details</div>
                    </div>`;
                }
            }
        } else {
            const chartEl = document.getElementById('individual-chart');
            if(chartEl) {
                chartEl.innerHTML = '<div class="flex items-center justify-center h-full text-gray-400">Please select a station</div>';
            }
        }
    } else if (activeTab === 'dry-season') {
        const stationId = UI.get('dry-station-select').value;
        const station = window.STATE.metadata.find(s => s.StationID === stationId);
        
        if (station) {
            try {
                const thresholds = Analysis.calculateWMOThresholds(window.STATE.timeSeries, stationId);
                const stats = Analysis.calculateFloodStats(window.STATE.timeSeries, stationId, thresholds.q90, thresholds.q95);
                UI.updateStatsCard('dry-stat', stats, thresholds.q90 || 0, thresholds.q95 || 0);
                
                ChartManager.renderIndividual('dry-chart', window.STATE.timeSeries, stationId, station.StationName, {
                    showWarn: UI.get('dry-toggle-warn').checked,
                    showDanger: UI.get('dry-toggle-danger').checked,
                    warnLvl: thresholds.q90, dangerLvl: thresholds.q95,
                    mode: 'seasonal',
                    warnColor: '#eab308', dangerColor: '#854d0e',
                    climatology: Analysis.calculateClimatology(window.STATE.timeSeries, stationId),
                    showMinMax: true, showAvg: true, showCurrentYear: true,
                    selectedYears: Array.from(UI.get('dry-years-select').selectedOptions).map(o=>o.value)
                });
            } catch(e) {
                console.error("Error rendering dry chart", e);
            }
        }
    }
}