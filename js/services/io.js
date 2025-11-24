import { db } from '../db.js';
import { UI } from '../ui.js';
import { Analysis } from './analysis.js';

export const IO = {
    // Handle Bulk CSV Import
    handleBulkImport: async (metaFile, dataFiles, worker) => {
        if (metaFile) {
            UI.showLoader('Parsing Metadata...');
            await new Promise((resolve, reject) => {
                Papa.parse(metaFile, {
                    header: true, skipEmptyLines: true,
                    complete: async (res) => {
                        if (res.data && res.data.length > 0) {
                            await db.saveMetadata(res.data);
                            resolve();
                        } else reject(new Error("Metadata empty"));
                    }, error: reject
                });
            });
        }

        if (dataFiles.length > 0) {
            let filesProcessed = 0;
            for (let file of dataFiles) {
                UI.showLoader(`Processing ${file.name}...`);
                await new Promise((resolve, reject) => {
                    worker.postMessage({ type: 'PARSE_CSV', payload: file });
                    const handleMessage = async (e) => {
                        const { type, data, error } = e.data;
                        if (type === 'CHUNK_PROCESSED') await db.saveTimeSeriesBatch(data);
                        else if (type === 'COMPLETE') {
                            filesProcessed++;
                            worker.removeEventListener('message', handleMessage);
                            resolve();
                        } else if (type === 'ERROR') {
                            worker.removeEventListener('message', handleMessage);
                            reject(error);
                        }
                    };
                    worker.addEventListener('message', handleMessage);
                });
            }
        }
        return true;
    },

    // Handle Single Station Merge
    handleSingleMerge: (stationID, file) => {
        return new Promise((resolve, reject) => {
            Papa.parse(file, {
                header: true, skipEmptyLines: true,
                complete: async (results) => {
                    const newData = [];
                    const colName = `WL_${stationID}`;
                    results.data.forEach(row => {
                        const dateStr = row.Date || row.DateTime || row.Time;
                        let date = new Date(dateStr);
                        if(isNaN(date.getTime())) {
                            const parts = dateStr.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
                            if (parts) date = new Date(parts[3], parts[2] - 1, parts[1]);
                        }
                        const valStr = row.Value || row['Water Level'] || row.WL || row[Object.keys(row)[1]]; 
                        const val = parseFloat(valStr);
                        if (!isNaN(date.getTime()) && !isNaN(val)) {
                            newData.push({ key: date.toISOString(), dt: date.getTime(), [colName]: val });
                        }
                    });
                    await db.mergeIndividualData(newData);
                    resolve(newData.length);
                },
                error: reject
            });
        });
    },

    // --- UPDATED EXPORT FUNCTION ---
    exportDatabase: (timeSeries, metadata, interval = 'raw') => {
        if (!timeSeries.length) return alert("No data to export.");
        
        UI.showLoader("Preparing Export...");

        // 1. Resample if needed
        let dataToExport = timeSeries;
        let filenameSuffix = "Raw";
        
        if (interval !== 'raw') {
            const hours = parseInt(interval);
            UI.showLoader(`Resampling to ${hours}H averages...`);
            
            // FIX: Extract ALL Station IDs from metadata and pass to resampler
            // This ensures we don't miss stations that might be missing in the first row of data
            const allStationIDs = metadata.map(s => s.StationID);
            
            dataToExport = Analysis.resampleTimeSeries(timeSeries, hours, allStationIDs);
            filenameSuffix = `${hours}H_Avg`;
        }

        // 2. Collect columns
        const allKeys = new Set();
        dataToExport.forEach(row => {
            Object.keys(row).forEach(key => {
                if (key !== 'key' && key !== 'dt') allKeys.add(key);
            });
        });
        const sortedKeys = ['Date', ...Array.from(allKeys).filter(k => k !== 'Date').sort()];

        // 3. Format Data
        const csvData = dataToExport.sort((a, b) => a.dt - b.dt).map(row => {
            const cleanRow = { Date: new Date(row.key).toLocaleString() };
            sortedKeys.forEach(key => {
                if (key !== 'Date') {
                    const val = row[key];
                    cleanRow[key] = (val !== undefined && val !== null) ? Number(val).toFixed(2) : "";
                }
            });
            return cleanRow;
        });

        // 4. Create Header Row
        const nameRow = { Date: "STATION NAME" };
        sortedKeys.forEach(key => {
            if (key !== 'Date') {
                const id = key.replace('WL_', '');
                const meta = metadata.find(s => s.StationID === id);
                nameRow[key] = meta ? meta.StationName : id;
            }
        });

        const finalData = [nameRow, ...csvData];
        const csv = Papa.unparse(finalData, { columns: sortedKeys });
        
        const blob = new Blob([csv], {type: 'text/csv;charset=utf-8;'});
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `BBHydro_Full_DB_${filenameSuffix}_${new Date().toISOString().slice(0,10)}.csv`;
        link.click();
        
        UI.hideLoader();
    }
};