export const Analysis = {
    // Calculate Q90 and Q95 thresholds for Low Flow
    calculateWMOThresholds: (timeSeries, stationId) => {
        const colName = `WL_${stationId}`;
        const values = timeSeries
            .map(row => row[colName])
            .filter(v => v != null && !isNaN(v))
            .sort((a, b) => a - b);

        if (values.length === 0) return { q90: null, q95: null };
        
        return {
            q90: values[Math.floor(values.length * 0.10)], 
            q95: values[Math.floor(values.length * 0.05)]
        };
    },

    // Calculate Long Term Average (Climatology)
    calculateClimatology: (timeSeries, stationId) => {
        const colName = `WL_${stationId}`;
        const dailyStats = new Array(366).fill(null).map(() => ({ sum: 0, count: 0, min: Infinity, max: -Infinity }));
        
        timeSeries.forEach(row => {
            const val = row[colName];
            if (val != null && !isNaN(val)) {
                const date = new Date(row.key);
                const start = new Date(date.getFullYear(), 0, 0);
                const dayOfYear = Math.floor((date - start) / 86400000);
                
                if (dayOfYear >= 1 && dayOfYear <= 366) {
                    const stats = dailyStats[dayOfYear - 1];
                    stats.sum += val; stats.count++;
                    if (val < stats.min) stats.min = val;
                    if (val > stats.max) stats.max = val;
                }
            }
        });

        // FIXED: Filter out days with no data to prevent null values in chart
        return dailyStats
            .map((d, i) => ({
                day: i + 1,
                avg: d.count ? d.sum / d.count : null,
                min: d.count ? d.min : null,
                max: d.count ? d.max : null,
                count: d.count
            }))
            .filter(d => d.count > 0); // Only return days with actual data
    },

    // Get current status stats for flood cards
    calculateFloodStats: (timeSeries, stationId, warn, danger) => {
        const colName = `WL_${stationId}`;
        const validData = timeSeries.filter(d => d[colName] != null).sort((a,b) => a.dt - b.dt);
        
        if (validData.length === 0) return null;

        const current = validData[validData.length - 1];
        const currentVal = current[colName];
        const yesterday = validData.find(d => d.dt >= current.dt - 86400000);
        const change = yesterday ? currentVal - yesterday[colName] : 0;

        return {
            current: currentVal,
            date: current.key,
            change: change,
            warnGap: warn ? warn - currentVal : null,
            dangerGap: danger ? danger - currentVal : null
        };
    },

    // --- UPDATED: ROBUST RESAMPLING ENGINE ---
    // Now requires 'allStationIDs' to ensure we don't miss stations that aren't in the first row
    resampleTimeSeries: (data, intervalHours, allStationIDs) => {
        if (!data || data.length === 0) return [];
        
        const intervalMs = intervalHours * 60 * 60 * 1000;
        
        // FIX: Force look for ALL stations provided in metadata
        let stationKeys = [];
        if (allStationIDs && allStationIDs.length > 0) {
            stationKeys = allStationIDs.map(id => `WL_${id}`);
        } else {
            // Fallback: Scan entire dataset for keys (Slow but safe if no metadata passed)
            const keySet = new Set();
            data.forEach(row => Object.keys(row).forEach(k => {
                if(k.startsWith('WL_')) keySet.add(k);
            }));
            stationKeys = Array.from(keySet);
        }
        
        // 1. Determine Range
        const minDt = Math.min(...data.map(d => d.dt));
        const maxDt = Math.max(...data.map(d => d.dt));
        
        // 2. Align Start Time
        const start = new Date(minDt);
        start.setMinutes(0, 0, 0);
        start.setHours(Math.floor(start.getHours() / intervalHours) * intervalHours);
        
        let current = start.getTime();
        const resampled = [];

        // 3. Iterate through time buckets
        while (current <= maxDt) {
            const end = current + intervalMs;
            
            // Find all raw data points within this time window
            const bucket = data.filter(d => d.dt >= current && d.dt < end);
            
            const row = {
                key: new Date(current).toISOString(),
                dt: current
            };
            
            // Average the values for each station using the COMPLETE list of keys
            stationKeys.forEach(k => {
                const vals = bucket.map(d => d[k]).filter(v => v != null && !isNaN(v));
                if (vals.length > 0) {
                    const sum = vals.reduce((a, b) => a + b, 0);
                    row[k] = sum / vals.length;
                } else {
                    row[k] = null;
                }
            });
            
            resampled.push(row);
            current += intervalMs;
        }
        
        return resampled;
    }
};