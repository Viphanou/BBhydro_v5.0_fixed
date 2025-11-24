import { UI } from './ui.js';
import { CONFIG } from './config.js';

export const Forecast = {
    init: () => {
        // Listeners
        const riverSelect = UI.get('forecast-river-select');
        if (riverSelect) riverSelect.addEventListener('change', Forecast.populateStations);

        const upSelect = UI.get('forecast-upstream-select');
        if (upSelect) upSelect.addEventListener('change', Forecast.resetResult);
        
        const downSelect = UI.get('forecast-downstream-select');
        if (downSelect) downSelect.addEventListener('change', Forecast.resetResult);
        
        const runBtn = UI.get('run-forecast-btn');
        if (runBtn) runBtn.addEventListener('click', Forecast.run);
        
        // Populate Initial Rivers
        if (window.STATE.metadata && window.STATE.metadata.length > 0) {
            const rivers = [...new Set(window.STATE.metadata.map(s => s.river).filter(Boolean))];
            UI.populateSelect('forecast-river-select', rivers);
            // Trigger initial station population
            Forecast.populateStations();
        }
    },

    populateStations: () => {
        const river = UI.get('forecast-river-select').value;
        if (!river) return;

        // 1. Filter Stations by River
        let stations = window.STATE.metadata.filter(s => s.river === river);

        // 2. SMART SORT: Sort by Latitude (Descending) to approximate Upstream -> Downstream
        stations.sort((a, b) => parseFloat(b.Latitude) - parseFloat(a.Latitude));

        // 3. Populate Dropdowns
        UI.populateSelect('forecast-upstream-select', stations.slice(0, -1), 'StationID', 'StationName');
        UI.populateSelect('forecast-downstream-select', stations.slice(1), 'StationID', 'StationName');
        
        if (stations.length >= 2) {
            UI.get('forecast-upstream-select').selectedIndex = 0;
            UI.get('forecast-downstream-select').selectedIndex = 0; 
        }
    },

    resetResult: () => {
        const resDiv = UI.get('forecast-results');
        if(resDiv) resDiv.classList.add('hidden');
    },

    run: () => {
        const upID = UI.get('forecast-upstream-select').value;
        const downID = UI.get('forecast-downstream-select').value;
        const method = UI.get('forecast-method').value;
        const days = parseInt(UI.get('forecast-days').value);

        if (!upID || !downID) return alert("Please select both stations.");
        if (upID === downID) return alert("Upstream and Downstream stations cannot be the same.");
        
        UI.showLoader("Calculating Lag & Regression...");

        setTimeout(() => {
            try {
                const result = Forecast.calculateForecast(upID, downID, method, days);
                Forecast.renderChart(result, upID, downID);
                Forecast.renderStats(result);
                UI.get('forecast-results').classList.remove('hidden');
            } catch (e) {
                console.error(e);
                alert("Forecasting Error: " + e.message);
            } finally {
                UI.hideLoader();
            }
        }, 100);
    },

    // --- ADVANCED MATH ENGINE ---
    calculateForecast: (upID, downID, method, forecastDays) => {
        const upCol = `WL_${upID}`;
        const downCol = `WL_${downID}`;
        const data = window.STATE.timeSeries;

        // 1. Align Data
        const pairedData = [];
        data.forEach(d => {
            if (d[upCol] != null && d[downCol] != null) {
                pairedData.push({ dt: d.dt, up: d[upCol], down: d[downCol], date: new Date(d.key) });
            }
        });
        pairedData.sort((a, b) => a.dt - b.dt);

        if (pairedData.length < 50) throw new Error("Not enough overlapping data points for regression (need >50).");

        // 2. Find Best Lag (Cross Correlation)
        let bestLag = 0;
        let bestCorrelation = -1;

        for (let lag = 0; lag <= 10; lag++) {
            let sumProduct = 0, sumUp = 0, sumDown = 0, count = 0;
            
            // Pearson Correlation
            // Calculate means first for better accuracy
            let meanUp = 0, meanDown = 0;
            for (let i = 0; i < pairedData.length - lag; i++) {
                meanUp += pairedData[i].up;
                meanDown += pairedData[i+lag].down;
            }
            meanUp /= (pairedData.length - lag);
            meanDown /= (pairedData.length - lag);

            for (let i = 0; i < pairedData.length - lag; i++) {
                const upVal = pairedData[i].up - meanUp;
                const downVal = pairedData[i + lag].down - meanDown;
                sumProduct += upVal * downVal;
                sumUp += upVal * upVal;
                sumDown += downVal * downVal;
            }
            
            const correlation = sumProduct / Math.sqrt(sumUp * sumDown);
            if (correlation > bestCorrelation) {
                bestCorrelation = correlation;
                bestLag = lag;
            }
        }

        // 3. Build Regression Model (y = mx + c) based on Best Lag
        let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0, n = 0;
        for (let i = 0; i < pairedData.length - bestLag; i++) {
            const x = pairedData[i].up;
            const y = pairedData[i + bestLag].down;
            sumX += x;
            sumY += y;
            sumXY += x * y;
            sumXX += x * x;
            n++;
        }
        const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
        const intercept = (sumY - slope * sumX) / n;

        // 4. Calculate Upstream Trend (For Extrapolation)
        // We need to know if the upstream river is rising or falling right now
        // to predict what it will feed into the downstream station later.
        const lastDataIdx = data.length - 1;
        let upstreamTrend = 0; // meters per day
        
        // Look at last 2 days (48h) of upstream data
        const upLatest = data[lastDataIdx][upCol];
        const upPastIdx = lastDataIdx - (24 / (data[1].dt - data[0].dt > 3600000 ? 24 : 1) * 2); // Approx 48h back
        
        if (upPastIdx >= 0 && data[upPastIdx][upCol] != null) {
            const upPast = data[upPastIdx][upCol];
            const daysDiff = (data[lastDataIdx].dt - data[upPastIdx].dt) / 86400000;
            upstreamTrend = (upLatest - upPast) / daysDiff;
        }

        // 5. Generate Forecast
        const forecastPoints = [];
        const recentObserved = [];
        
        // Collect recent observed context
        for(let i = lastDataIdx - 30; i <= lastDataIdx; i++) {
            if(data[i] && data[i][downCol] != null) {
                recentObserved.push({ date: new Date(data[i].key), val: data[i][downCol] });
            }
        }

        const latestTime = data[lastDataIdx].dt;
        const latestUpstreamVal = data[lastDataIdx][upCol];

        for(let i = 1; i <= forecastDays; i++) {
            const targetTime = latestTime + (i * 86400000); 
            const lookbackTime = targetTime - (bestLag * 86400000);
            
            let driverValue = null;
            let isExtrapolated = false;

            // Check if lookback time is in the past (Real Data)
            if (lookbackTime <= latestTime) {
                // Find actual measured upstream value
                for(let k = data.length-1; k >= 0; k--) {
                    if (Math.abs(data[k].dt - lookbackTime) < 43200000) {
                        driverValue = data[k][upCol];
                        break;
                    }
                }
            } else {
                // Lookback is in the future (Beyond Lag Window)
                // We must EXTRAPOLATE the upstream river state
                isExtrapolated = true;
                const daysInFuture = (lookbackTime - latestTime) / 86400000;
                
                // Damped Trend: Trend reduces by 10% each day to prevent runaway forecasts
                const damping = Math.pow(0.9, daysInFuture); 
                driverValue = latestUpstreamVal + (upstreamTrend * daysInFuture * damping);
            }

            if (driverValue == null) driverValue = latestUpstreamVal; // Safety fallback

            let predicted = (slope * driverValue) + intercept;
            forecastPoints.push({
                date: new Date(targetTime),
                val: predicted,
                isExtrapolated: isExtrapolated
            });
        }

        return {
            recentObserved,
            forecastPoints,
            stats: {
                lag: bestLag,
                correlation: bestCorrelation,
                formula: `Q_down = ${slope.toFixed(2)} * Q_up(t-${bestLag}d) + ${intercept.toFixed(2)}`
            }
        };
    },

    renderChart: (result, upID, downID) => {
        const obsTrace = {
            x: result.recentObserved.map(d => d.date),
            y: result.recentObserved.map(d => d.val),
            mode: 'lines',
            name: 'Observed',
            line: { color: '#2563eb', width: 3 }
        };

        // Split forecast into "High Confidence" (Driven by Real Upstream Data) 
        // and "Low Confidence" (Driven by Extrapolated Trend)
        const firmForecast = result.forecastPoints.filter(d => !d.isExtrapolated);
        const trendForecast = result.forecastPoints.filter(d => d.isExtrapolated);

        // Add the last observed/firm point to connect the lines smoothly
        if(firmForecast.length > 0 && result.recentObserved.length > 0) {
            firmForecast.unshift({date: result.recentObserved[result.recentObserved.length-1].date, val: result.recentObserved[result.recentObserved.length-1].val});
        }
        if(trendForecast.length > 0 && firmForecast.length > 0) {
            trendForecast.unshift(firmForecast[firmForecast.length-1]);
        } else if (trendForecast.length > 0 && result.recentObserved.length > 0) {
             trendForecast.unshift({date: result.recentObserved[result.recentObserved.length-1].date, val: result.recentObserved[result.recentObserved.length-1].val});
        }

        const firmTrace = {
            x: firmForecast.map(d => d.date),
            y: firmForecast.map(d => d.val),
            mode: 'lines+markers',
            name: `Forecast (Lag Driven)`,
            line: { color: '#f97316', width: 2 },
            marker: { size: 6 }
        };

        const trendTrace = {
            x: trendForecast.map(d => d.date),
            y: trendForecast.map(d => d.val),
            mode: 'lines',
            name: `Forecast (Trend Proj.)`,
            line: { color: '#f97316', width: 2, dash: 'dot' },
            hoverinfo: 'y+text',
            text: 'Uncertain: Based on upstream trend projection'
        };

        const layout = {
            title: { text: `Forecast Model: ${upID} ⮕ ${downID}`, font: { size: 14 } },
            xaxis: { title: 'Date', tickformat: '%b %d' },
            yaxis: { title: 'Water Level (m)' },
            margin: { t: 40, r: 20, l: 50, b: 40 },
            showlegend: true,
            legend: { orientation: 'h', y: -0.15 }
        };

        const traces = [obsTrace];
        if(firmForecast.length > 0) traces.push(firmTrace);
        if(trendForecast.length > 0) traces.push(trendTrace);

        Plotly.newPlot('forecast-chart', traces, layout, CONFIG.CHART_CONFIG);
    },

    renderStats: (result) => {
        UI.get('fc-stat-lag').textContent = `${result.stats.lag} Days`;
        
        const corrEl = UI.get('fc-stat-corr');
        const corr = result.stats.correlation;
        corrEl.textContent = corr.toFixed(3);
        
        // Color Code Confidence
        if (corr > 0.8) corrEl.className = "font-bold text-green-600";
        else if (corr > 0.5) corrEl.className = "font-bold text-yellow-600";
        else corrEl.className = "font-bold text-red-600";

        UI.get('fc-stat-formula').textContent = result.stats.formula;
    }
};