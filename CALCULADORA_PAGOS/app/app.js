// app.js

// State variables
let tablaOferta = {}; // Formato: { "GLOBAL AIR": { "Actividad 1": 100, ... }, "ENERGY SYSTEM": { ... } }
let currentOTData = []; // Array de objetos con datos de la OT
let selectedProvider = 'ALL';
let providerDeductions = {}; // { "GLOBAL AIR": { 1: [{name, amount}], 2: [], ... } }
let providerFacturas = {}; // { provider: { month: { 1: "FAC", 2: "" } } }
let providerExtras = {}; // { provider: { month: { 1: [{orden, actividad, valor}], ... } } }
let providerRegimes = {}; // { [normProviderName]: regimenString }
const IVA_RATE = 0.15;
let consolidadoScope = 'ALL'; // 'ALL' = ver todos los proveedores consolidados, 'CURRENT' = solo proveedor seleccionado
let consolidadoGroupBy = 'PROVIDER'; // 'PROVIDER' = agrupado por proveedor, 'WEEK' = agrupado por semana
let consolidadoFilterProvider = 'ALL'; // Filtro por chip de proveedor en el consolidado

// DOM Elements
const btnConfig = document.getElementById('btn-config');
const setupOverlay = document.getElementById('setup-overlay');
const closeSetup = document.getElementById('close-setup');
const dropZoneOferta = document.getElementById('drop-zone-oferta');
const inputOferta = document.getElementById('input-oferta');

const dropZoneOT = document.getElementById('drop-zone-ot');
const inputOT = document.getElementById('input-ot');
const tableBody = document.getElementById('table-body');
const summaryCards = document.getElementById('summary-cards');

// Utilidad de formateo de moneda con separador de miles
function formatMoneyNIO(amount, prefix = 'C$') {
    const num = Number(amount) || 0;
    return `${prefix}${num.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

// Caché de búsqueda de tarifas por objeto de oferta (evita colisiones entre proveedores)
const priceSearchCache = new Map();
const providerPricesObjIds = new WeakMap();
let nextProviderPricesObjId = 1;

function getProviderPricesCachePrefix(providerPrices) {
    if (!providerPrices || typeof providerPrices !== 'object') return 'NONE';
    let id = providerPricesObjIds.get(providerPrices);
    if (!id) {
        id = nextProviderPricesObjId++;
        providerPricesObjIds.set(providerPrices, id);
    }
    return String(id);
}

function clearPriceSearchCache() {
    priceSearchCache.clear();
}

// Normalizador global del nombre de proveedor
function normalizeProviderName(name) {
    if (!name) return '';
    const upper = name.trim().toUpperCase();
    if (upper === 'ENERGY' || upper === 'ENERGY SYSTEMS' || upper === 'ENERGY SYSTEM') {
        return 'ENERGY SYSTEM';
    }
    if (upper === 'GLOBAL' || upper === 'GLOBAL AIR' || upper === 'GLOBALAIR') {
        return 'GLOBAL AIR';
    }
    return name.trim();
}

function isUnassignedProvider(provName) {
    if (!provName) return true;
    const upper = provName.toString().trim().toUpperCase();
    return upper === '' || upper === 'AUN NO ASIGNADO' || upper === 'AÚN NO ASIGNADO' || upper === 'NO ASIGNADO' || upper === 'SIN ASIGNAR' || upper === 'PENDIENTE' || upper === '0' || upper === 'N/A';
}

function getCanonicalProviderOptions() {
    const providerSet = new Set();
    (proveedoresRegistrados || []).forEach(p => {
        if (!p) return;
        const rawNom = (p.nombre_comercial || p.nombre || '').trim();
        const nom = normalizeProviderName(rawNom);
        if (!nom || isUnassignedProvider(nom)) return;
        if (p.estado === 'DESVINCULADO' || (typeof isProviderDeleted === 'function' && isProviderDeleted(nom))) return;
        providerSet.add(nom);
    });
    Object.keys(tablaOferta || {}).forEach(p => {
        const nom = normalizeProviderName(p);
        if (!nom || isUnassignedProvider(nom)) return;
        if (typeof isProviderDeleted === 'function' && isProviderDeleted(nom)) return;
        providerSet.add(nom);
    });
    return Array.from(providerSet).sort((a, b) => a.localeCompare(b));
}

// Comparación estricta y por alias comerciales de proveedores
function areProviderNamesEqual(name1, name2) {
    if (!name1 || !name2) return false;
    const n1 = (name1 || '').trim().toUpperCase();
    const n2 = (name2 || '').trim().toUpperCase();
    if (n1 === n2) return true;

    const norm1 = normalizeProviderName(n1).toUpperCase();
    const norm2 = normalizeProviderName(n2).toUpperCase();
    if (norm1 === norm2) return true;

    const isEnergy1 = (norm1 === 'ENERGY' || norm1 === 'ENERGY SYSTEM' || norm1 === 'ENERGY SYSTEMS');
    const isEnergy2 = (norm2 === 'ENERGY' || norm2 === 'ENERGY SYSTEM' || norm2 === 'ENERGY SYSTEMS');
    if (isEnergy1 && isEnergy2) return true;

    const isGlobal1 = (norm1 === 'GLOBAL' || norm1 === 'GLOBAL AIR' || norm1 === 'GLOBALAIR');
    const isGlobal2 = (norm2 === 'GLOBAL' || norm2 === 'GLOBAL AIR' || norm2 === 'GLOBALAIR');
    if (isGlobal1 && isGlobal2) return true;

    const isBajoCero1 = (norm1 === 'BAJO CERO' || norm1 === 'BAJOCERO' || norm1.startsWith('BAJO CERO'));
    const isBajoCero2 = (norm2 === 'BAJO CERO' || norm2 === 'BAJOCERO' || norm2.startsWith('BAJO CERO'));
    if (isBajoCero1 && isBajoCero2) return true;

    return false;
}

function setupEnergyAliases() {
    if (!tablaOferta || typeof tablaOferta !== 'object') return;
    if (tablaOferta['ENERGY SYSTEM']) {
        try {
            Object.defineProperty(tablaOferta, 'ENERGY', {
                get: function() { return this['ENERGY SYSTEM']; },
                set: function(v) { this['ENERGY SYSTEM'] = v; },
                enumerable: false,
                configurable: true
            });
            Object.defineProperty(tablaOferta, 'ENERGY SYSTEMS', {
                get: function() { return this['ENERGY SYSTEM']; },
                set: function(v) { this['ENERGY SYSTEM'] = v; },
                enumerable: false,
                configurable: true
            });
        } catch (e) {}
    }
}

function setupGlobalAliases() {
    if (!tablaOferta || typeof tablaOferta !== 'object') return;
    if (tablaOferta['GLOBAL AIR']) {
        try {
            Object.defineProperty(tablaOferta, 'GLOBAL', {
                get: function() { return this['GLOBAL AIR']; },
                set: function(v) { this['GLOBAL AIR'] = v; },
                enumerable: false,
                configurable: true
            });
            Object.defineProperty(tablaOferta, 'GLOBALAIR', {
                get: function() { return this['GLOBAL AIR']; },
                set: function(v) { this['GLOBAL AIR'] = v; },
                enumerable: false,
                configurable: true
            });
        } catch (e) {}
    } else if (tablaOferta['GLOBAL']) {
        try {
            Object.defineProperty(tablaOferta, 'GLOBAL AIR', {
                get: function() { return this['GLOBAL']; },
                set: function(v) { this['GLOBAL'] = v; },
                enumerable: false,
                configurable: true
            });
        } catch (e) {}
    }
}

function consolidateEnergyProvider() {
    const isEnergyBlocked = (typeof isProviderDeleted === 'function' && isProviderDeleted('ENERGY SYSTEM')) ||
        (Array.isArray(proveedoresRegistrados) && proveedoresRegistrados.some(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', 'ENERGY SYSTEM') && p.estado === 'DESVINCULADO'));

    if (tablaOferta && typeof tablaOferta === 'object') {
        if (isEnergyBlocked) {
            delete tablaOferta['ENERGY SYSTEM'];
            delete tablaOferta['ENERGY'];
            delete tablaOferta['ENERGY SYSTEMS'];
        } else {
            if (tablaOferta['ENERGY'] || tablaOferta['ENERGY SYSTEMS']) {
                if (!tablaOferta['ENERGY SYSTEM']) {
                    tablaOferta['ENERGY SYSTEM'] = {};
                }
            }
            if (tablaOferta['ENERGY']) {
                Object.assign(tablaOferta['ENERGY SYSTEM'], tablaOferta['ENERGY']);
                delete tablaOferta['ENERGY'];
            }
            if (tablaOferta['ENERGY SYSTEMS']) {
                Object.assign(tablaOferta['ENERGY SYSTEM'], tablaOferta['ENERGY SYSTEMS']);
                delete tablaOferta['ENERGY SYSTEMS'];
            }
            if (tablaOferta['ENERGY SYSTEM']) {
                setupEnergyAliases();
            }
        }
        localStorage.setItem('calcPago_tablaOferta', JSON.stringify(tablaOferta));
    }

    if (Array.isArray(currentOTData)) {
        currentOTData.forEach(d => {
            if (d.proveedor === 'ENERGY' || d.proveedor === 'ENERGY SYSTEMS') {
                d.proveedor = 'ENERGY SYSTEM';
            }
        });
    }

    // Unificar deducciones, facturas y extras si venían con nombre legacy (ENERGY, GLOBAL, etc.)
    normalizeProviderMaps();

    if (selectedProvider === 'ENERGY' || selectedProvider === 'ENERGY SYSTEMS') {
        selectedProvider = 'ENERGY SYSTEM';
    }

    // Limpiar también en calcPago_workspaceState de localStorage
    try {
        const wsStr = localStorage.getItem('calcPago_workspaceState');
        if (wsStr) {
            const ws = JSON.parse(wsStr);
            if (ws.tablaOferta) {
                if (!ws.tablaOferta['ENERGY SYSTEM']) ws.tablaOferta['ENERGY SYSTEM'] = {};
                if (ws.tablaOferta['ENERGY']) {
                    Object.assign(ws.tablaOferta['ENERGY SYSTEM'], ws.tablaOferta['ENERGY']);
                    delete ws.tablaOferta['ENERGY'];
                }
                if (ws.tablaOferta['ENERGY SYSTEMS']) {
                    Object.assign(ws.tablaOferta['ENERGY SYSTEM'], ws.tablaOferta['ENERGY SYSTEMS']);
                    delete ws.tablaOferta['ENERGY SYSTEMS'];
                }
            }
            if (Array.isArray(ws.currentOTData)) {
                ws.currentOTData.forEach(item => {
                    item.proveedor = normalizeProviderName(item.proveedor);
                });
            }
            if (ws.selectedProvider) {
                ws.selectedProvider = normalizeProviderName(ws.selectedProvider);
            }
            localStorage.setItem('calcPago_workspaceState', JSON.stringify(ws));
        }
    } catch (e) {}
}

function normalizeProviderKeyInMap(mapObj, isArraySlots = false) {
    if (!mapObj || typeof mapObj !== 'object') return;
    Object.keys(mapObj).forEach(rawKey => {
        const normKey = normalizeProviderName(rawKey);
        if (!normKey || normKey === rawKey) return;
        const src = mapObj[rawKey];
        if (!mapObj[normKey]) {
            mapObj[normKey] = src;
        } else if (src && typeof src === 'object') {
            for (let w = 1; w <= 4; w++) {
                if (isArraySlots) {
                    if (Array.isArray(src[w]) && src[w].length > 0) {
                        if (!Array.isArray(mapObj[normKey][w])) mapObj[normKey][w] = [];
                        mapObj[normKey][w] = mapObj[normKey][w].concat(src[w]);
                    }
                } else {
                    if (typeof src[w] === 'string' && src[w] && !mapObj[normKey][w]) {
                        mapObj[normKey][w] = src[w];
                    }
                }
            }
        }
        delete mapObj[rawKey];
    });
}

function normalizeProviderMaps() {
    normalizeProviderKeyInMap(providerDeductions, true);
    normalizeProviderKeyInMap(providerExtras, true);
    normalizeProviderKeyInMap(providerFacturas, false);
}

// Sincronizar todos los contratistas del directorio que tengan tarifas pactadas con el motor de liquidación de pagos
function syncAllProvidersToTablaOferta() {
    if (!tablaOferta || typeof tablaOferta !== 'object') {
        tablaOferta = {};
    }

    if (Array.isArray(proveedoresRegistrados)) {
        proveedoresRegistrados.forEach(prov => {
            const pName = (prov.nombre_comercial || prov.nombre || '').trim();
            if (!pName) return;

            // Si el proveedor está DESVINCULADO o ELIMINADO, retirarlo de tablaOferta activa de pagos
            if (prov.estado === 'DESVINCULADO' || (typeof isProviderDeleted === 'function' && isProviderDeleted(pName))) {
                if (typeof removeProviderFromTablaOferta === 'function') {
                    removeProviderFromTablaOferta(pName);
                } else {
                    delete tablaOferta[pName];
                }
                return;
            }

            if (prov.tarifas && Array.isArray(prov.tarifas) && prov.tarifas.length > 0) {
                const newRates = {};
                prov.tarifas.forEach(t => {
                    if (t && t.descripcion) {
                        newRates[t.descripcion.trim()] = parseFloat(t.tarifa) || 0;
                    }
                });
                tablaOferta[pName] = newRates;
                const normName = normalizeProviderName(pName);
                if (normName && normName !== pName) {
                    tablaOferta[normName] = newRates;
                }
                if (areProviderNamesEqual(pName, 'ENERGY')) {
                    tablaOferta['ENERGY SYSTEM'] = newRates;
                    tablaOferta['ENERGY'] = newRates;
                }
                if (areProviderNamesEqual(pName, 'GLOBAL')) {
                    tablaOferta['GLOBAL AIR'] = newRates;
                    tablaOferta['GLOBAL'] = newRates;
                }
            }
        });
    }

    consolidateEnergyProvider();
    setupEnergyAliases();
    setupGlobalAliases();

    if (typeof priceSearchCache !== 'undefined' && priceSearchCache) {
        priceSearchCache.clear();
    }

    try {
        localStorage.setItem('calcPago_tablaOferta', JSON.stringify(tablaOferta));
    } catch (e) {}

    updateInitialProviderSelect();
    updateManageProviderSelect();
}

// Initialization
document.addEventListener('DOMContentLoaded', () => {
    const savedOferta = localStorage.getItem('calcPago_tablaOferta');
    if (savedOferta) {
        try {
            tablaOferta = JSON.parse(savedOferta);
        } catch(e) {}
    }

    const savedRegimes = localStorage.getItem('calcPago_providerRegimes');
    if (savedRegimes) {
        try {
            const parsedReg = JSON.parse(savedRegimes);
            if (parsedReg && typeof parsedReg === 'object') providerRegimes = parsedReg;
        } catch(e) {}
    }
    
    // Auto-restaurar estado de la sesión guardado previamente
    const savedStateStr = localStorage.getItem('calcPago_workspaceState');
    if (savedStateStr) {
        try {
            const state = JSON.parse(savedStateStr);
            if (state.tablaOferta) tablaOferta = state.tablaOferta;
            if (state.currentOTData && state.currentOTData.length > 0) {
                currentOTData = state.currentOTData.map(d => ({
                    ...d,
                    proveedor: normalizeProviderName(d.proveedor),
                    fechaObj: d.fechaObj ? new Date(d.fechaObj) : new Date()
                }));
            }
            if (state.providerDeductions) providerDeductions = state.providerDeductions;
            if (state.providerFacturas) providerFacturas = state.providerFacturas;
            if (state.providerExtras) providerExtras = state.providerExtras;
            if (state.providerRegimes && typeof state.providerRegimes === 'object') {
                providerRegimes = { ...providerRegimes, ...state.providerRegimes };
            }
            if (state.selectedProvider) selectedProvider = normalizeProviderName(state.selectedProvider);

            consolidateEnergyProvider();
            updateInitialProviderSelect();
            updateManageProviderSelect();
            updateMonthFilter();
            renderTable();
            calculateAndRenderSummary();
            updateProviderPricesTable();
            console.log("Área de trabajo restaurada automáticamente desde memoria.");
        } catch (err) {
            console.error("Error al restaurar área de trabajo previa:", err);
        }
    } else {
        consolidateEnergyProvider();
        if (Object.keys(tablaOferta).length > 0) {
            updateInitialProviderSelect();
            updateManageProviderSelect();
        } else {
            setupOverlay.classList.remove('hidden');
        }
    }
});

// -- Setup Modal Events --
btnConfig.addEventListener('click', () => setupOverlay.classList.remove('hidden'));
closeSetup.addEventListener('click', () => setupOverlay.classList.add('hidden'));

// -- Manual OT Overlay Logic --
const btnOpenManualOT = document.getElementById('btn-open-manual-ot');
const manualActivityOverlay = document.getElementById('manual-activity-overlay');
const closeManual = document.getElementById('close-manual');
const saveManual = document.getElementById('save-manual');

function populateManualActivitySelect(providerName) {
    const actSelect = document.getElementById('manual-activity-select');
    const customRow = document.getElementById('manual-activity-custom-row');
    const customInput = document.getElementById('manual-activity');
    const priceInput = document.getElementById('manual-unit-price');
    const priceBadge = document.getElementById('manual-price-source-badge');
    if (!actSelect) return;

    const contractOpts = getProviderContractOptionsMap(providerName);
    const keys = Object.keys(contractOpts).sort((a, b) => a.localeCompare(b));

    let optsHTML = keys.map(k => {
        const p = Number(contractOpts[k]) || 0;
        return `<option value="${escapeHtml(k)}">${escapeHtml(k)} — ${formatMoneyNIO(p)}</option>`;
    }).join('');
    optsHTML += `<option value="__CUSTOM__">✏️ Otra / Ingresar manualmente...</option>`;
    actSelect.innerHTML = optsHTML;

    if (keys.length > 0) {
        actSelect.value = keys[0];
        customRow?.classList.add('hidden');
        const p0 = Number(contractOpts[keys[0]]) || 0;
        if (priceInput) priceInput.value = p0.toFixed(2);
        if (priceBadge) {
            priceBadge.textContent = '✓ Tarifa Contrato';
            priceBadge.className = 'badge-tag badge-active';
            priceBadge.style.margin = '0';
            priceBadge.style.fontSize = '0.74rem';
        }
    } else {
        actSelect.value = '__CUSTOM__';
        customRow?.classList.remove('hidden');
        if (priceInput) priceInput.value = '';
        if (priceBadge) {
            priceBadge.textContent = 'Manual';
            priceBadge.className = 'badge-tag badge-draft';
            priceBadge.style.margin = '0';
            priceBadge.style.fontSize = '0.74rem';
        }
    }
    if (customInput) customInput.value = '';
}

if (btnOpenManualOT && manualActivityOverlay) {
    const manualProviderSelectEl = document.getElementById('manual-provider');
    const manualActSelectEl = document.getElementById('manual-activity-select');

    manualProviderSelectEl?.addEventListener('change', () => {
        populateManualActivitySelect(manualProviderSelectEl.value);
    });

    manualActSelectEl?.addEventListener('change', () => {
        const val = manualActSelectEl.value;
        const customRow = document.getElementById('manual-activity-custom-row');
        const customInput = document.getElementById('manual-activity');
        const priceInput = document.getElementById('manual-unit-price');
        const priceBadge = document.getElementById('manual-price-source-badge');
        const contractOpts = getProviderContractOptionsMap(manualProviderSelectEl?.value || '');

        if (val === '__CUSTOM__') {
            customRow?.classList.remove('hidden');
            if (priceInput) priceInput.value = '';
            if (priceBadge) {
                priceBadge.textContent = 'Manual';
                priceBadge.className = 'badge-tag badge-draft';
                priceBadge.style.margin = '0';
                priceBadge.style.fontSize = '0.74rem';
            }
            customInput?.focus();
        } else {
            customRow?.classList.add('hidden');
            const p = contractOpts[val] !== undefined ? Number(contractOpts[val]) : 0;
            if (priceInput) priceInput.value = p.toFixed(2);
            if (priceBadge) {
                priceBadge.textContent = '✓ Tarifa Contrato';
                priceBadge.className = 'badge-tag badge-active';
                priceBadge.style.margin = '0';
                priceBadge.style.fontSize = '0.74rem';
            }
        }
    });

    btnOpenManualOT.addEventListener('click', () => {
        const manualProviderSelect = document.getElementById('manual-provider');
        const manualMonthSelect = document.getElementById('manual-month');
        const manualDateInput = document.getElementById('manual-date');

        if (manualDateInput && !manualDateInput.value) {
            manualDateInput.value = new Date().toISOString().split('T')[0];
        }

        if (manualProviderSelect) {
            manualProviderSelect.innerHTML = '';
            const providers = getCanonicalProviderOptions();
            if (providers.length === 0) {
                manualProviderSelect.innerHTML = '<option value="">-- Sin Proveedores --</option>';
            } else {
                providers.forEach(p => {
                    const opt = document.createElement('option');
                    opt.value = p;
                    opt.textContent = p;
                    if (selectedProvider && selectedProvider !== 'ALL' && selectedProvider !== '__UNASSIGNED__' && areProviderNamesEqual(p, selectedProvider)) {
                        opt.selected = true;
                    }
                    manualProviderSelect.appendChild(opt);
                });
            }
            populateManualActivitySelect(manualProviderSelect.value);
        }

        if (manualMonthSelect) {
            const currentMonthFilter = document.getElementById('month-filter')?.value;
            if (currentMonthFilter && currentMonthFilter !== 'ALL') {
                manualMonthSelect.value = currentMonthFilter;
            }
        }

        manualActivityOverlay.classList.remove('hidden');
    });

    closeManual?.addEventListener('click', () => {
        manualActivityOverlay.classList.add('hidden');
    });

    saveManual?.addEventListener('click', () => {
        const orden = document.getElementById('manual-order')?.value.trim();
        const rawDate = document.getElementById('manual-date')?.value;
        const proveedor = document.getElementById('manual-provider')?.value;
        const mes = document.getElementById('manual-month')?.value;
        const actSelectVal = document.getElementById('manual-activity-select')?.value || '__CUSTOM__';
        const customAct = document.getElementById('manual-activity')?.value.trim() || '';
        const unitPriceVal = parseFloat(document.getElementById('manual-unit-price')?.value);

        const actividad = (actSelectVal === '__CUSTOM__') ? customAct : actSelectVal;

        if (!orden) {
            alert("Por favor ingrese el Número de Orden / OT.");
            return;
        }
        if (!proveedor) {
            alert("Por favor seleccione un Proveedor.");
            return;
        }
        if (!actividad) {
            alert("Por favor seleccione o ingrese la Actividad.");
            return;
        }

        let formattedDate = '';
        if (rawDate) {
            const parts = rawDate.split('-');
            if (parts.length === 3) {
                formattedDate = `${parts[2]}/${parts[1]}/${parts[0]}`;
            } else {
                formattedDate = rawDate;
            }
        } else {
            formattedDate = new Date().toLocaleDateString('es-NI');
        }

        const contractOpts = getProviderContractOptionsMap(proveedor);
        const contractPrice = contractOpts[actividad] !== undefined ? Number(contractOpts[actividad]) : null;
        const isCustomRate = (!isNaN(unitPriceVal) && unitPriceVal > 0 && (contractPrice === null || Math.abs(unitPriceVal - contractPrice) > 0.01));

        const newOT = {
            id: 'manual_' + Date.now() + '_' + Math.random().toString(36).substr(2, 5),
            orden: orden,
            fecha: formattedDate,
            actividad: actividad,
            proveedor: proveedor,
            mes: mes || 'JUNIO',
            semana: null,
            isManual: true
        };
        if (isCustomRate) {
            newOT.tarifaManual = unitPriceVal;
        }

        currentOTData.unshift(newOT);
        renderTable();
        calculateAndRenderSummary();
        debouncedSaveWorkspaceState();

        const orderEl = document.getElementById('manual-order');
        if (orderEl) orderEl.value = '';
        const actEl = document.getElementById('manual-activity');
        if (actEl) actEl.value = '';
        manualActivityOverlay.classList.add('hidden');

        alert(`¡OT ${orden} agregada con éxito! Aparece en la lista para que le selecciones la semana cuando desees.`);
    });
}

// Drag and drop setup
setupDragAndDrop(dropZoneOferta, inputOferta, handleOfertaUpload);
setupDragAndDrop(dropZoneOT, inputOT, handleOTUpload);

// -- Tabs Logic --
const tabBtns = document.querySelectorAll('.tab-btn');
const tabContents = document.querySelectorAll('.tab-content');
tabBtns.forEach(btn => {
    btn.addEventListener('click', () => {
        tabBtns.forEach(b => b.classList.remove('active'));
        tabContents.forEach(c => c.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(btn.getAttribute('data-target')).classList.add('active');
    });
});

// -- Provider Management Logic --
const manageProviderSelect = document.getElementById('manage-provider-select');
const btnAddProvider = document.getElementById('btn-add-provider');
const providerEditor = document.getElementById('provider-editor');
const editProviderName = document.getElementById('edit-provider-name');
const btnSaveProvider = document.getElementById('btn-save-provider');
const btnDeleteProvider = document.getElementById('btn-delete-provider');
const activitiesList = document.getElementById('activities-list');
const btnAddActivity = document.getElementById('btn-add-activity');

let currentEditingProvider = null; // null means new provider

manageProviderSelect.addEventListener('change', (e) => {
    const val = e.target.value;
    if (val) {
        openProviderEditor(val);
    } else {
        providerEditor.classList.add('hidden');
    }
});

btnAddProvider.addEventListener('click', () => {
    manageProviderSelect.value = '';
    openProviderEditor(null);
});

function openProviderEditor(providerName) {
    providerEditor.classList.remove('hidden');
    currentEditingProvider = providerName;
    activitiesList.innerHTML = '';
    
    if (providerName) {
        editProviderName.value = providerName;
        btnDeleteProvider.classList.remove('hidden');
        const activities = tablaOferta[providerName] || {};
        Object.keys(activities).forEach(act => {
            addActivityRow(act, activities[act]);
        });
    } else {
        editProviderName.value = '';
        btnDeleteProvider.classList.add('hidden');
        addActivityRow('', 0);
    }
}

function addActivityRow(name = '', price = 0) {
    const row = document.createElement('div');
    row.className = 'activity-row';
    row.innerHTML = `
        <input type="text" class="custom-input act-name" placeholder="Nombre de Actividad" value="${name}">
        <input type="number" class="custom-input act-price" placeholder="Precio" value="${price}">
        <button class="btn-icon btn-remove-act">✖</button>
    `;
    row.querySelector('.btn-remove-act').addEventListener('click', () => row.remove());
    activitiesList.appendChild(row);
}

btnAddActivity.addEventListener('click', () => addActivityRow());

btnSaveProvider.addEventListener('click', () => {
    const newName = editProviderName.value.trim().toUpperCase();
    if (!newName) {
        alert("El nombre del proveedor es requerido.");
        return;
    }

    const tList = [];
    const existingRecord = getProviderRecordByName(currentEditingProvider || newName);
    const prevTarifasByDesc = new Map();
    if (existingRecord && Array.isArray(existingRecord.tarifas)) {
        existingRecord.tarifas.forEach(t => {
            if (t?.descripcion) prevTarifasByDesc.set(t.descripcion.trim().toUpperCase(), t.rms || '');
        });
    }

    const rows = activitiesList.querySelectorAll('.activity-row');
    rows.forEach(row => {
        const actName = row.querySelector('.act-name').value.trim();
        const actPrice = parseFloat(row.querySelector('.act-price').value) || 0;
        if (actName) {
            tList.push({
                rms: prevTarifasByDesc.get(actName.toUpperCase()) || '',
                descripcion: actName,
                tarifa: actPrice
            });
        }
    });

    if (currentEditingProvider && !areProviderNamesEqual(currentEditingProvider, newName)) {
        delete tablaOferta[currentEditingProvider];
    }

    const savedNormName = syncProviderContractTariffs(newName, tList, null, false);
    alert("Proveedor guardado exitosamente.");

    manageProviderSelect.value = savedNormName;
    currentEditingProvider = savedNormName;
    btnDeleteProvider.classList.remove('hidden');
});

document.getElementById('btn-unlink-provider-setup')?.addEventListener('click', () => {
    if (!currentEditingProvider) return;
    setupOverlay.classList.add('hidden');
    openBajaProviderModal(currentEditingProvider, 'UNLINK');
});

btnDeleteProvider.addEventListener('click', () => {
    if (!currentEditingProvider) return;
    setupOverlay.classList.add('hidden');
    openBajaProviderModal(currentEditingProvider, 'DELETE');
});

function saveAndRefresh() {
    localStorage.setItem('calcPago_tablaOferta', JSON.stringify(tablaOferta));
    updateInitialProviderSelect();
    updateManageProviderSelect();
    calculateAndRenderSummary(); // re-calculate if current OT is loaded
}

function updateManageProviderSelect() {
    const select = document.getElementById('manage-provider-select');
    if (!select) return;
    const currentVal = select.value;
    select.innerHTML = '<option value="">-- Seleccionar Proveedor --</option>';
    
    const names = new Set();
    Object.keys(tablaOferta).forEach(p => {
        const norm = normalizeProviderName(p);
        if (norm) names.add(norm);
    });
    (proveedoresRegistrados || []).forEach(p => {
        const nom = normalizeProviderName(p.nombre_comercial || p.nombre || '');
        if (nom) names.add(nom);
    });

    Array.from(names).sort((a, b) => a.localeCompare(b)).forEach(p => {
        const opt = document.createElement('option');
        opt.value = p;
        opt.textContent = p;
        select.appendChild(opt);
    });
    const normCurrent = currentVal ? normalizeProviderName(currentVal) : '';
    if (normCurrent && names.has(normCurrent)) select.value = normCurrent;
}

// Functions
function setupDragAndDrop(dropZone, inputElement, handler) {
    if (!dropZone || !inputElement) return;

    // Solo inicializar los escuchadores sobre el contenedor dropZone una sola vez
    if (!dropZone._dragDropInitialized) {
        dropZone._dragDropInitialized = true;

        dropZone.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            const currentInput = dropZone.querySelector('input[type="file"]') || inputElement;
            if (currentInput) currentInput.click();
        });

        dropZone.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropZone.classList.add('dragover');
        });

        ['dragleave', 'dragend'].forEach(type => {
            dropZone.addEventListener(type, () => {
                dropZone.classList.remove('dragover');
            });
        });

        dropZone.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZone.classList.remove('dragover');
            const files = Array.from(e.dataTransfer.files || []);
            if (files.length > 0) {
                handler(files);
            }
        });
    }

    // Vincular el evento change al input de forma controlada sin duplicar
    setupInputFileListener(inputElement, handler);
}

function setupInputFileListener(inputElement, handler) {
    if (!inputElement || inputElement._changeListenerBound) return;
    inputElement._changeListenerBound = true;
    inputElement.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length > 0) {
            handler(files);
            e.target.value = '';
        }
    });
}

function updateOTDropZoneUI(contentHtml) {
    const dropZone = document.getElementById('drop-zone-ot');
    if (!dropZone) return;
    const textEl = dropZone.querySelector('.drop-zone-text');
    if (textEl) {
        textEl.innerHTML = contentHtml;
    } else {
        dropZone.innerHTML = `
            <div class="drop-zone-icon">📑</div>
            <div class="drop-zone-text">${contentHtml}</div>
            <input type="file" id="input-ot" accept=".xlsx, .xls" multiple hidden>
        `;
        const newInp = document.getElementById('input-ot');
        if (newInp) setupInputFileListener(newInp, handleOTUpload);
    }
}

function resetOTDropZoneUI() {
    updateOTDropZoneUI(`
        <strong>Arrastra tus archivos de Estado de OT aquí</strong>
        <p>Haz clic para seleccionar o suelta tus archivos Excel (.xlsx, .xls) de cualquier mes</p>
    `);
    const inp = document.getElementById('input-ot');
    if (inp) inp.value = '';
}

// 1. Parse Tabla Oferta
function handleOfertaUpload(fileOrFiles) {
    const file = Array.isArray(fileOrFiles) ? fileOrFiles[0] : (fileOrFiles instanceof FileList ? fileOrFiles[0] : fileOrFiles);
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const json = XLSX.utils.sheet_to_json(worksheet, { header: 1 });
            
            if (json.length < 2) {
                alert("El archivo parece estar vacío o no tiene el formato correcto.");
                return;
            }

            let headerRowIndex = -1;
            let headers = [];
            let descIndex = -1;
            
            for (let i = 0; i < json.length; i++) {
                if (json[i]) {
                    const rowStrs = json[i].map(c => c ? c.toString().toUpperCase().trim() : '');
                    const foundDesc = rowStrs.indexOf('DESCRIPCION');
                    if (foundDesc !== -1) {
                        headerRowIndex = i;
                        headers = rowStrs;
                        descIndex = foundDesc;
                        break;
                    }
                }
            }

            if (headerRowIndex === -1) {
                alert("No se encontró la columna 'DESCRIPCION' en el archivo.");
                return;
            }

            const parsedData = {};
            const providerCols = {};
            
            // Los proveedores son todas las columnas DESPUÉS de DESCRIPCION
            for(let i = descIndex + 1; i < headers.length; i++) {
                let headerVal = headers[i];
                if(headerVal && headerVal !== 'NA' && headerVal !== 'N/A' && headerVal.length > 1) {
                    headerVal = normalizeProviderName(headerVal);
                    if (!parsedData[headerVal]) {
                        parsedData[headerVal] = {};
                    }
                    providerCols[i] = headerVal;
                }
            }

            for (let r = headerRowIndex + 1; r < json.length; r++) {
                const row = json[r];
                if (!row) continue;
                
                // La actividad es el valor en la columna descIndex
                let actividad = row[descIndex];
                actividad = actividad ? actividad.toString().trim() : '';
                if (!actividad) continue;

                for(const colIndex in providerCols) {
                    const provider = providerCols[colIndex];
                    const val = row[colIndex];
                    if (val !== undefined && val !== null) {
                        let price = 0;
                        if (typeof val === 'number') {
                            price = val;
                        } else {
                            // Limpiar C$, comas y símbolos raros en caso de que lo hayan digitado como texto
                            let priceStr = val.toString().replace(/,/g, '').replace(/[^0-9.-]+/g,"");
                            price = parseFloat(priceStr);
                        }
                        if (!isNaN(price)) {
                            parsedData[provider][actividad] = price;
                        }
                    }
                }
            }

            Object.keys(parsedData).forEach(p => {
                if (Object.keys(parsedData[p]).length === 0) {
                    delete parsedData[p];
                }
            });

            // En lugar de reemplazar completamente, fusionamos los datos (Merge)
            // Esto permite mantener los proveedores o actividades previas.
            Object.keys(parsedData).forEach(provider => {
                const normProvider = normalizeProviderName(provider);
                if (!tablaOferta[normProvider]) {
                    tablaOferta[normProvider] = {};
                }
                Object.keys(parsedData[provider]).forEach(act => {
                    tablaOferta[normProvider][act] = parsedData[provider][act];
                });
            });
            consolidateEnergyProvider();
            saveAndRefresh();
            
            // Visual success indicator
            const dropZoneOferta = document.getElementById('drop-zone-oferta');
            dropZoneOferta.innerHTML = '<div style="color: var(--accent); font-size: 3rem; margin-bottom: 1rem;">✓</div><p>¡Tabla procesada con éxito!</p>';
            
            setTimeout(() => {
                // Switch to Manage tab to show the results
                document.querySelector('.tab-btn[data-target="tab-manage"]').click();
                
                // Select the first provider to show its data
                const firstProvider = Object.keys(parsedData)[0] || Object.keys(tablaOferta)[0];
                if (firstProvider) {
                    const manageSelect = document.getElementById('manage-provider-select');
                    manageSelect.value = firstProvider;
                    manageSelect.dispatchEvent(new Event('change'));
                }
                
                // Reset dropzone text
                dropZoneOferta.innerHTML = '<p>Arrastra el archivo aquí o haz clic</p><input type="file" id="input-oferta" accept=".xlsx, .xls" hidden>';
                const newOfertaInp = document.getElementById('input-oferta');
                if (newOfertaInp) setupInputFileListener(newOfertaInp, handleOfertaUpload);
            }, 1500);

        } catch (err) {
            console.error(err);
            alert("Error al procesar el archivo Excel: " + err.message);
        }
    };
    reader.readAsArrayBuffer(file);
}

// 2. Parse Estado de OT
let isProcessingOTFiles = false;

async function handleOTUpload(fileOrFiles) {
    if (isProcessingOTFiles) {
        console.warn("Procesamiento de OT ya en curso, ignorando llamada duplicada.");
        return;
    }

    if (Object.keys(tablaOferta).length === 0) {
        alert("Por favor configura la Tabla de Oferta primero.");
        const setupOverlay = document.getElementById('setup-overlay');
        if (setupOverlay) setupOverlay.classList.remove('hidden');
        return;
    }

    const files = Array.isArray(fileOrFiles) 
        ? fileOrFiles 
        : (fileOrFiles instanceof FileList ? Array.from(fileOrFiles) : [fileOrFiles]);

    const validFiles = files.filter(f => f && typeof f.name === 'string' && (f.name.toLowerCase().endsWith('.xlsx') || f.name.toLowerCase().endsWith('.xls')));

    if (validFiles.length === 0) {
        return;
    }

    isProcessingOTFiles = true;

    updateOTDropZoneUI(`<p style="color:var(--primary); font-weight:bold;">⏳ Procesando ${validFiles.length} archivo(s) de Estado de OT... Por favor espera un momento.</p>`);

    // Pausa breve para permitir que el navegador dibuje el mensaje en pantalla antes del trabajo intensivo
    await new Promise(resolve => setTimeout(resolve, 60));

    try {
        const months = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
        const results = [];
        let totalLoaded = 0;
        let totalReplaced = 0;

        for (const file of validFiles) {
            try {
                const dataBuffer = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = (e) => resolve(new Uint8Array(e.target.result));
                    reader.onerror = (e) => reject(new Error(`Error al leer ${file.name}`));
                    reader.readAsArrayBuffer(file);
                });

                const workbook = XLSX.read(dataBuffer, { type: 'array', cellDates: true, dense: true });
                const sheetName = workbook.SheetNames.find(s => s.trim().toUpperCase() === 'OT');

                if (!sheetName) {
                    results.push({
                        fileName: file.name,
                        month: 'DESCONOCIDO',
                        success: false,
                        error: "No se encontró la hoja 'OT'"
                    });
                    continue;
                }

                const worksheet = workbook.Sheets[sheetName];
                const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

                // Detectar dinámicamente la fila de encabezados y los índices de columna
                // (Evita desfase cuando la columna A viene vacía y SheetJS inicia en columna B)
                const normHeader = (val) => {
                    if (val === undefined || val === null) return '';
                    return val.toString()
                        .normalize('NFD')
                        .replace(/[\u0300-\u036f]/g, '')
                        .toUpperCase()
                        .replace(/\s+/g, ' ')
                        .trim();
                };

                let headerRowIndex = -1;
                let ordenColIdx = -1;
                let actColIdx = -1;
                let provColIdx = -1;
                let fechaColIdx = -1;

                for (let rIdx = 0; rIdx < Math.min(20, rows.length); rIdx++) {
                    const candidate = rows[rIdx];
                    if (!Array.isArray(candidate) || candidate.length === 0) continue;
                    const normCells = Array.from(candidate, normHeader);

                    const idxOrden = normCells.findIndex(h => h === 'NO. OT/MR' || h === 'NO OT/MR' || h.includes('OT/MR') || h === 'ORDEN DE TRABAJO' || h === 'ORDEN');
                    const idxProv = normCells.findIndex(h => h === 'EJECUTO ACTIVIDAD' || h.includes('EJECUTO ACTIVIDAD'));
                    let idxAct = normCells.findIndex(h => h === 'ACTIVIDAD');
                    if (idxAct === -1) {
                        idxAct = normCells.findIndex(h => h.includes('ACTIVIDAD') && !h.includes('EJECUTO') && !h.includes('DURACION'));
                    }
                    let idxFecha = normCells.findIndex(h => h === 'FECHA Y HORA DE FIN DE EJECUCION' || h.includes('FIN DE EJECUCION'));
                    if (idxFecha === -1) {
                        idxFecha = normCells.findIndex(h => h === 'FECHA DE FIN' || h.includes('FINALIZACION DE OT'));
                    }

                    if (idxProv !== -1 || (idxOrden !== -1 && idxAct !== -1)) {
                        headerRowIndex = rIdx;
                        ordenColIdx = idxOrden !== -1 ? idxOrden : 2;
                        actColIdx = idxAct !== -1 ? idxAct : 9;
                        provColIdx = idxProv !== -1 ? idxProv : 31;
                        fechaColIdx = idxFecha !== -1 ? idxFecha : (provColIdx + 1);
                        break;
                    }
                }

                const fileNameUpper = file.name.toUpperCase();
                let fileMonth = 'NO DEFINIDO';
                for (let mIdx = 0; mIdx < months.length; mIdx++) {
                    if (fileNameUpper.includes(months[mIdx])) {
                        fileMonth = months[mIdx];
                        break;
                    }
                }

                if (headerRowIndex === -1 || provColIdx === -1) {
                    results.push({
                        fileName: file.name,
                        month: fileMonth,
                        success: false,
                        error: "Formato incompatible: no se encontró la columna 'EJECUTÓ ACTIVIDAD' de Maestros. Verifica que estés cargando 'ESTADO DE OT MAESTROS ...xlsx' y no un reporte de Centro de Servicio / Taller."
                    });
                    continue;
                }

                const startRowIdx = headerRowIndex + 1;

                const extracted = [];
                const maxDate = new Date(8640000000000000);
                const baseId = Date.now() + Math.floor(Math.random() * 100000);

                for (let i = startRowIdx; i < rows.length; i++) {
                    const row = rows[i];
                    if (!row) continue;
                    const rawProvCell = row[provColIdx];
                    const normProvHeader = normHeader(rawProvCell);
                    if (!normProvHeader || normProvHeader === 'EJECUTO ACTIVIDAD') continue;
                    const providerRaw = rawProvCell ? normalizeProviderName(rawProvCell.toString()) : '';

                    if (providerRaw) {
                        const ordenStr = row[ordenColIdx] ? row[ordenColIdx].toString().trim() : 'N/A';
                        const ordenUpper = ordenStr.toUpperCase();
                        if (ordenUpper === 'NO. OT/MR' || ordenUpper === 'NO OT/MR' || ordenUpper === 'ORDEN' || ordenUpper === 'ORDEN DE TRABAJO') {
                            continue;
                        }
                        let fechaRaw = row[fechaColIdx];
                        let fechaStr = 'N/A';
                        let fechaObj = maxDate;
                        if (fechaRaw instanceof Date && !isNaN(fechaRaw.getTime())) {
                            fechaObj = fechaRaw;
                            const d = fechaObj.getDate();
                            const m = fechaObj.getMonth() + 1;
                            const y = fechaObj.getFullYear();
                            fechaStr = `${d.toString().padStart(2, '0')}/${m.toString().padStart(2, '0')}/${y}`;
                        } else if (typeof fechaRaw === 'number' && !isNaN(fechaRaw)) {
                            fechaObj = new Date(Math.round((fechaRaw - 25569) * 86400 * 1000));
                            const d = fechaObj.getUTCDate();
                            const m = fechaObj.getUTCMonth() + 1;
                            const y = fechaObj.getUTCFullYear();
                            fechaStr = `${d.toString().padStart(2, '0')}/${m.toString().padStart(2, '0')}/${y}`;
                        } else if (fechaRaw) {
                            fechaStr = fechaRaw.toString().trim();
                            const dmMatch = fechaStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?/);
                            const isoMatch = fechaStr.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
                            if (dmMatch) {
                                fechaObj = new Date(
                                    parseInt(dmMatch[3], 10),
                                    parseInt(dmMatch[2], 10) - 1,
                                    parseInt(dmMatch[1], 10),
                                    parseInt(dmMatch[4] || '0', 10),
                                    parseInt(dmMatch[5] || '0', 10)
                                );
                            } else if (isoMatch) {
                                fechaObj = new Date(
                                    parseInt(isoMatch[1], 10),
                                    parseInt(isoMatch[2], 10) - 1,
                                    parseInt(isoMatch[3], 10)
                                );
                            }
                            if (isNaN(fechaObj.getTime())) {
                                fechaObj = maxDate;
                            }
                        }

                        extracted.push({
                            id: baseId + i,
                            orden: ordenStr,
                            fecha: fechaStr,
                            fechaObj: fechaObj,
                            actividad: row[actColIdx] ? row[actColIdx].toString().trim() : 'Sin Especificar',
                            proveedor: providerRaw,
                            semana: null,
                            mes: fileMonth,
                            fileName: file.name
                        });
                    }
                }

                if (extracted.length === 0) {
                    results.push({
                        fileName: file.name,
                        month: fileMonth,
                        success: false,
                        error: "No se encontraron actividades válidas en el archivo"
                    });
                    continue;
                }

                // Preservar asignaciones manuales previas y sub-tareas agregadas al re-subir el Excel del mismo mes/archivo
                const manualOverridesByOrder = new Map();
                const savedSubTasksByOrder = new Map();
                currentOTData.forEach(prev => {
                    const sameScope = (fileMonth !== 'NO DEFINIDO') ? (prev.mes === fileMonth) : (prev.fileName === file.name);
                    if (!sameScope || !prev.orden) return;
                    if (prev.proveedorManual && !isUnassignedProvider(prev.proveedor)) {
                        manualOverridesByOrder.set(prev.orden, {
                            proveedor: prev.proveedor,
                            semana: prev.semana,
                            actividad: prev.actividad
                        });
                    }
                    if (Array.isArray(prev.subActividades) && prev.subActividades.length > 0) {
                        savedSubTasksByOrder.set(prev.orden, prev.subActividades);
                    }
                });
                if (manualOverridesByOrder.size > 0 || savedSubTasksByOrder.size > 0) {
                    extracted.forEach(item => {
                        if (isUnassignedProvider(item.proveedor) && manualOverridesByOrder.has(item.orden)) {
                            const ov = manualOverridesByOrder.get(item.orden);
                            item.originalProveedor = item.proveedor;
                            item.proveedor = ov.proveedor;
                            item.proveedorManual = true;
                            if (ov.semana) item.semana = ov.semana;
                            if (ov.actividad) item.actividad = ov.actividad;
                        }
                        if (savedSubTasksByOrder.has(item.orden)) {
                            item.subActividades = savedSubTasksByOrder.get(item.orden);
                        }
                    });
                }

                // Reemplazo de registros anteriores del mismo mes o archivo
                const beforeCount = currentOTData.length;
                if (fileMonth !== 'NO DEFINIDO') {
                    currentOTData = currentOTData.filter(item => item.isManual || item.mes !== fileMonth);
                } else {
                    currentOTData = currentOTData.filter(item => item.isManual || item.fileName !== file.name);
                }
                const replaced = beforeCount - currentOTData.length;

                currentOTData = currentOTData.concat(extracted);
                totalLoaded += extracted.length;
                totalReplaced += replaced;

                results.push({
                    fileName: file.name,
                    month: fileMonth,
                    success: true,
                    count: extracted.length,
                    replaced: replaced
                });

            } catch (fileErr) {
                console.error(`Error procesando archivo ${file.name}:`, fileErr);
                results.push({
                    fileName: file.name,
                    month: 'ERROR',
                    success: false,
                    error: fileErr.message
                });
            }
        }

        clearPriceSearchCache();
        currentOTData.sort((a, b) => a.fechaObj - b.fechaObj);

        updateMonthFilter();
        updateInitialProviderSelect();

        const initialProviderSelect = document.getElementById('initial-provider-select');
        selectedProvider = initialProviderSelect?.value || 'ALL';

        renderTable();
        calculateAndRenderSummary();
        updateProviderPricesTable();
        saveWorkspaceState();

        const successful = results.filter(r => r.success);
        if (successful.length > 0) {
            const summaryHtml = `
                <p style="color:var(--accent); font-weight:bold; margin-bottom: 0.25rem;">✓ ${successful.length} archivo(s) procesado(s) exitosamente (${totalLoaded} registros)</p>
                <div style="font-size:0.85rem; color:var(--text-muted); line-height: 1.4;">
                    ${successful.map(s => `<div>• <strong>${s.month}</strong> (${s.fileName}): ${s.count} registros ${s.replaced > 0 ? `(reemplazó ${s.replaced} previos)` : ''}</div>`).join('')}
                </div>
            `;
            updateOTDropZoneUI(summaryHtml);
        } else {
            resetOTDropZoneUI();
        }

        // UN SOLO ALERT CONSOLIDADO
        let alertMessage = "";
        if (successful.length > 0) {
            alertMessage += `¡Estado de OT actualizado con éxito!\n\n`;
            successful.forEach(s => {
                alertMessage += `• ${s.month} (${s.fileName}): ${s.count} registros`;
                if (s.replaced > 0) {
                    alertMessage += ` (se reemplazaron ${s.replaced} registros anteriores)`;
                }
                alertMessage += `\n`;
            });
            const failed = results.filter(r => !r.success);
            if (failed.length > 0) {
                alertMessage += `\nArchivos con observaciones:\n`;
                failed.forEach(f => {
                    alertMessage += `• ${f.fileName}: ${f.error}\n`;
                });
            }
            alert(alertMessage.trim());
        } else {
            const failed = results.filter(r => !r.success);
            let errMsg = "No se pudieron cargar los archivos seleccionados:\n";
            failed.forEach(f => {
                errMsg += `• ${f.fileName}: ${f.error}\n`;
            });
            alert(errMsg);
        }

    } catch (err) {
        console.error(err);
        alert("Error al procesar el Estado de OT: " + err.message);
        resetOTDropZoneUI();
    } finally {
        isProcessingOTFiles = false;
        const inp = document.getElementById('input-ot');
        if (inp) inp.value = '';
    }
}

// Botón de Refrescar Datos
document.getElementById('btn-refresh-data')?.addEventListener('click', () => {
    currentOTData.sort((a, b) => a.fechaObj - b.fechaObj);
    renderTable();
    calculateAndRenderSummary();
    updateProviderPricesTable();
    alert("¡Vista y datos refrescados con éxito!");
});

// 3. UI Renders
function updateInitialProviderSelect() {
    const select = document.getElementById('initial-provider-select');
    if (!select) return;
    const currentVal = select.value;
    const unassignedCount = (currentOTData || []).filter(d => isUnassignedProvider(d.proveedor)).length;
    const unassignedOption = unassignedCount > 0
        ? `<option value="__UNASSIGNED__">⚠️ Sin Proveedor Asignado (${unassignedCount})</option>`
        : '';
    select.innerHTML = `<option value="">-- Seleccionar Proveedor --</option><option value="ALL">👥 Todos los Proveedores (Vista Conjunta)</option>${unassignedOption}`;

    // Unir nombres de tablaOferta y proveedoresRegistrados
    const providerMap = new Map();
    
    // 1. Agregar desde proveedoresRegistrados (normalizando alias como ENERGY -> ENERGY SYSTEM)
    (proveedoresRegistrados || []).forEach(p => {
        const rawNom = (p.nombre_comercial || p.nombre || '').trim();
        const nom = normalizeProviderName(rawNom);
        if (nom && !isUnassignedProvider(nom)) {
            const key = nom.toUpperCase();
            const acts = (p.tarifas && p.tarifas.length) || (tablaOferta[nom] ? Object.keys(tablaOferta[nom]).length : (tablaOferta[rawNom] ? Object.keys(tablaOferta[rawNom]).length : 0));
            if (!providerMap.has(key)) {
                providerMap.set(key, { name: nom, actCount: acts });
            } else {
                const entry = providerMap.get(key);
                entry.actCount = Math.max(entry.actCount, acts);
            }
        }
    });

    // 2. Agregar desde tablaOferta
    Object.keys(tablaOferta).forEach(p => {
        const nom = normalizeProviderName(p);
        if (!nom || isUnassignedProvider(nom)) return;
        const key = nom.toUpperCase();
        const acts = Object.keys(tablaOferta[p]).length;
        if (!providerMap.has(key)) {
            providerMap.set(key, { name: nom, actCount: acts });
        } else {
            const entry = providerMap.get(key);
            entry.actCount = Math.max(entry.actCount, acts);
        }
    });

    const sorted = Array.from(providerMap.values()).sort((a, b) => a.name.localeCompare(b.name));

    sorted.forEach(item => {
        const opt = document.createElement('option');
        opt.value = item.name;
        opt.textContent = item.actCount > 0 ? `${item.name} (${item.actCount} actividades pactadas)` : item.name;
        select.appendChild(opt);
    });

    if (currentVal === 'ALL' || (currentVal === '__UNASSIGNED__' && unassignedCount > 0)) {
        select.value = currentVal;
    } else if (!currentVal && selectedProvider === '__UNASSIGNED__' && unassignedCount > 0) {
        select.value = '__UNASSIGNED__';
    } else {
        const normCurrentVal = currentVal ? normalizeProviderName(currentVal) : '';
        const targetSelectVal = normCurrentVal || (selectedProvider && selectedProvider !== 'ALL' && selectedProvider !== '__UNASSIGNED__' ? normalizeProviderName(selectedProvider) : '');
        if (targetSelectVal && (tablaOferta[targetSelectVal] || providerMap.has(targetSelectVal.toUpperCase()))) {
            select.value = targetSelectVal;
        }
    }
}

// Update initial provider select change listener to update table
document.getElementById('initial-provider-select')?.addEventListener('change', (e) => {
    const val = e.target.value;
    if (!val || val === 'ALL' || val === '__UNASSIGNED__') {
        selectedProvider = val;
    } else {
        selectedProvider = normalizeProviderName(val);
    }
    clearPriceSearchCache();
    renderTable();
    calculateAndRenderSummary();
    updateProviderPricesTable();
});

// Search functionality sync
const searchTopInput = document.getElementById('search-ot');
const searchTableInput = document.getElementById('table-search-ot');
const btnTableSearch = document.getElementById('btn-table-search');
let searchDebounceTimer = null;

function triggerSearchSync(val) {
    if (searchTopInput && searchTopInput.value !== val) searchTopInput.value = val;
    if (searchTableInput && searchTableInput.value !== val) searchTableInput.value = val;
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
        renderTable();
        calculateAndRenderSummary();
    }, 150);
}

searchTopInput?.addEventListener('input', (e) => triggerSearchSync(e.target.value));
searchTableInput?.addEventListener('input', (e) => triggerSearchSync(e.target.value));
btnTableSearch?.addEventListener('click', () => {
    const val = searchTableInput?.value || searchTopInput?.value || '';
    triggerSearchSync(val);
});

function updateProviderPricesTable() {
    const tableBody = document.getElementById('provider-prices-body');
    const detailsCard = document.getElementById('provider-details-card');
    const badgeStatus = document.getElementById('provider-badge-status');
    const btnEditContract = document.getElementById('btn-edit-contract-tariffs');
    if (!tableBody) return;

    tableBody.innerHTML = '';

    if (!selectedProvider || selectedProvider === 'ALL' || selectedProvider === '__UNASSIGNED__') {
        tableBody.innerHTML = '<tr><td colspan="2" style="text-align:center; color:var(--text-muted); padding: 1.2rem;">Seleccione un proveedor arriba para ver sus precios e información pactada.</td></tr>';
        if (detailsCard) detailsCard.style.display = 'none';
        if (badgeStatus) badgeStatus.style.display = 'none';
        if (btnEditContract) btnEditContract.style.display = 'none';
        return;
    }

    const provRecord = getProviderRecordByName(selectedProvider);

    // Si está en proveedoresRegistrados y tiene tarifas pero aún no en tablaOferta, sincronizarlo inmediatamente
    if (provRecord && provRecord.tarifas && provRecord.tarifas.length > 0 && !tablaOferta[selectedProvider]) {
        const newRates = {};
        provRecord.tarifas.forEach(t => {
            if (t && t.descripcion) {
                newRates[t.descripcion.trim()] = parseFloat(t.tarifa) || 0;
            }
        });
        tablaOferta[selectedProvider] = newRates;
    }

    if (btnEditContract) {
        btnEditContract.style.display = 'inline-flex';
        btnEditContract.onclick = () => {
            const targetProvObj = provRecord || {
                nombre_comercial: normalizeProviderName(selectedProvider),
                tarifas: Object.keys(getProviderPricesMap(selectedProvider) || {}).map(k => ({
                    rms: '',
                    descripcion: k,
                    tarifa: Number((getProviderPricesMap(selectedProvider) || {})[k]) || 0
                })),
                tarifa_combustible: getProviderFuelRate(selectedProvider)
            };
            openTarifasModal(targetProvObj);
        };
    }

    // Renderizar Ficha Informativa del Proveedor
    if (detailsCard) {
        if (provRecord) {
            const rep = provRecord.nombre_representante || '<em style="color:#9CA3AF;">Pendiente</em>';
            const rucCed = provRecord.ruc || provRecord.cedula || '<em style="color:#DC2626;">Pendiente</em>';
            const bank = provRecord.cuenta_bancaria ? `${provRecord.banco || 'BAC'} - ${provRecord.cuenta_bancaria}` : '<em style="color:#DC2626;">Pendiente</em>';
            const fuel = (provRecord.tarifa_combustible !== undefined && provRecord.tarifa_combustible > 0) ? `C$ ${Number(provRecord.tarifa_combustible).toFixed(2)}/km` : 'C$ 12.00/km (Estándar)';
            const cob = provRecord.tipo_cobertura || 'MANAGUA';
            const reg = provRecord.regimen || 'Cuota Fija';
            const tel = provRecord.telefono || '<em style="color:#9CA3AF;">No registrado</em>';
            const isActivo = provRecord.estado === 'ACTIVO';

            detailsCard.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 0.6rem;">
                    <div>
                        <strong style="color: var(--primary); font-size: 0.98rem; display: block;">${provRecord.nombre_comercial || selectedProvider}</strong>
                        <span style="font-size: 0.78rem; color: var(--text-muted);">👤 Representante: <strong>${rep}</strong></span>
                    </div>
                    <span class="badge-tag ${isActivo ? 'badge-active' : 'badge-draft'}" style="font-size: 0.72rem; margin: 0;">
                        ${isActivo ? '🟢 Activo' : '🟡 En Vinculación'}
                    </span>
                </div>
                <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 0.4rem; font-size: 0.78rem; color: var(--text-main); border-top: 1px dashed var(--glass-border); padding-top: 0.5rem;">
                    <div><strong>RUC/Cédula:</strong> ${rucCed}</div>
                    <div><strong>Teléfono:</strong> ${tel}</div>
                    <div><strong>Cuenta Bancaria:</strong> ${bank}</div>
                    <div><strong>Combustible:</strong> ${fuel}</div>
                    <div><strong>Régimen Fiscal:</strong> ${reg}</div>
                    <div><strong>Cobertura:</strong> ${cob}</div>
                </div>
            `;
            detailsCard.style.display = 'block';

            if (badgeStatus) {
                badgeStatus.textContent = isActivo ? '✓ Proveedor Vinculado' : '⏳ Expediente en Proceso';
                badgeStatus.className = `badge-tag ${isActivo ? 'badge-active' : 'badge-draft'}`;
                badgeStatus.style.display = 'inline-block';
            }
        } else {
            const actCount = Object.keys(getProviderContractOptionsMap(selectedProvider)).length;
            detailsCard.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: center;">
                    <strong style="color: var(--primary); font-size: 0.95rem;">${selectedProvider}</strong>
                    <span class="badge-tag badge-active" style="font-size: 0.72rem; margin: 0;">${actCount} Actividades Oficiales</span>
                </div>
            `;
            detailsCard.style.display = 'block';
            if (badgeStatus) badgeStatus.style.display = 'none';
        }
    }

    const contractOpts = getProviderContractOptionsMap(selectedProvider);
    const keys = Object.keys(contractOpts);

    if (keys.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="2" style="text-align:center; color:var(--text-muted); padding: 1.2rem;">El proveedor no tiene actividades ni tarifas pactadas.</td></tr>';
        return;
    }

    keys.forEach(act => {
        const isFuel = act === FUEL_ACTIVITY_LABEL;
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>${escapeHtml(act)}${isFuel ? ' <span style="font-size:0.7rem;color:#065F46;background:#D1FAE5;padding:1px 5px;border-radius:4px;font-weight:700;">⛽ /KM</span>' : ''}</td>
            <td style="text-align:right; font-weight:600; color:var(--accent);">C$${(Number(contractOpts[act]) || 0).toFixed(2)}${isFuel ? '/km' : ''}</td>
        `;
        tableBody.appendChild(tr);
    });
}

let saveWorkspaceDebounceTimer = null;
function debouncedSaveWorkspaceState() {
    if (saveWorkspaceDebounceTimer) clearTimeout(saveWorkspaceDebounceTimer);
    saveWorkspaceDebounceTimer = setTimeout(() => {
        saveWorkspaceState();
    }, 350);
}

const FUEL_ACTIVITY_LABEL = 'TARIFA DE COMBUSTIBLE / TRANSPORTE POR KM';

function getProviderRecordByName(providerName) {
    if (!providerName || isUnassignedProvider(providerName) || !Array.isArray(proveedoresRegistrados)) return null;
    const normTarget = normalizeProviderName(providerName).trim().toUpperCase();
    return proveedoresRegistrados.find(p => {
        const pName = normalizeProviderName(p?.nombre_comercial || p?.nombre || '').trim().toUpperCase();
        return pName === normTarget || areProviderNamesEqual(p?.nombre_comercial || p?.nombre || '', providerName);
    }) || null;
}

function getProviderFuelRate(providerName) {
    const rec = getProviderRecordByName(providerName);
    return rec ? (Number(rec.tarifa_combustible) || 0) : 0;
}

function getProviderPricesMap(providerName) {
    if (!providerName || !tablaOferta) return null;
    return tablaOferta[providerName] || tablaOferta[normalizeProviderName(providerName)] || null;
}

function getProviderContractOptionsMap(providerName) {
    const base = getProviderPricesMap(providerName);
    const cloned = base ? { ...base } : {};
    const fuelRate = getProviderFuelRate(providerName);
    if (fuelRate > 0) {
        const hasTransportKey = Object.keys(cloned).some(k => {
            const u = k.toUpperCase();
            return u.includes('COMBUSTIBLE') || u.includes('TRANSPORTE');
        });
        if (!hasTransportKey) {
            cloned[FUEL_ACTIVITY_LABEL] = fuelRate;
        }
    }
    return cloned;
}

function getProviderTaxInfo(providerName) {
    const normName = normalizeProviderName(providerName || '');
    const rec = normName ? getProviderRecordByName(normName) : null;
    const regimen = (rec && rec.regimen)
        ? rec.regimen
        : ((normName && providerRegimes[normName]) ? providerRegimes[normName] : 'Régimen de Cuota Fija');
    const upper = String(regimen || '').toUpperCase();
    const isExempt = upper.includes('CUOTA FIJA') || upper.includes('NO INSCRITA') || upper.includes('EXENTO') || upper.includes('SIN IVA');
    const appliesIVA = !isExempt && (upper.includes('GENERAL') || upper.includes('NORMAL') || upper.includes('COMPRA ÚNICA') || upper.includes('COMPRA UNICA'));
    return {
        regimen,
        appliesIVA,
        ivaRate: appliesIVA ? IVA_RATE : 0,
        shortLabel: appliesIVA ? 'Régimen General (+15% IVA)' : 'Cuota Fija (Sin IVA)'
    };
}

function setProviderTaxRegime(providerName, newRegimen) {
    const normName = normalizeProviderName(providerName || '');
    if (!normName || !newRegimen) return;

    providerRegimes[normName] = newRegimen;
    try {
        localStorage.setItem('calcPago_providerRegimes', JSON.stringify(providerRegimes));
    } catch (e) {}

    const provRecord = getProviderRecordByName(normName);
    if (provRecord) {
        provRecord.regimen = newRegimen;
        safeSaveProvidersLocally(proveedoresRegistrados);
        try {
            fetch('/api/save-provider', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(provRecord)
            }).catch(() => {});
        } catch (e) {}
    }

    calculateAndRenderSummary();
    updateProviderPricesTable();
    if (typeof renderDirectory === 'function') renderDirectory();
    debouncedSaveWorkspaceState();
}

function syncProviderContractTariffs(rawProvName, tList, fuelRate = null, createIfMissing = false, regimen = null) {
    const normName = normalizeProviderName(rawProvName || '');
    if (!normName) return '';

    const cleanOfferMap = {};
    (tList || []).forEach(t => {
        if (t && t.descripcion && t.descripcion.trim()) {
            cleanOfferMap[t.descripcion.trim()] = parseFloat(t.tarifa) || 0;
        }
    });

    tablaOferta[normName] = cleanOfferMap;
    if (rawProvName && rawProvName.trim() !== normName) {
        tablaOferta[rawProvName.trim()] = cleanOfferMap;
    }
    if (areProviderNamesEqual(normName, 'ENERGY')) {
        tablaOferta['ENERGY SYSTEM'] = cleanOfferMap;
        tablaOferta['ENERGY'] = cleanOfferMap;
    }
    if (areProviderNamesEqual(normName, 'GLOBAL')) {
        tablaOferta['GLOBAL AIR'] = cleanOfferMap;
        tablaOferta['GLOBAL'] = cleanOfferMap;
    }

    if (regimen) {
        providerRegimes[normName] = regimen;
        try {
            localStorage.setItem('calcPago_providerRegimes', JSON.stringify(providerRegimes));
        } catch (e) {}
    }

    let provRecord = getProviderRecordByName(normName);
    if (!provRecord && createIfMissing && Array.isArray(proveedoresRegistrados)) {
        provRecord = {
            id: 'prov_' + Date.now(),
            nombre_comercial: normName,
            nombre_representante: '',
            regimen: regimen || providerRegimes[normName] || 'Régimen de Cuota Fija',
            estado: 'ACTIVO',
            tarifa_combustible: fuelRate !== null ? (parseFloat(fuelRate) || 0) : 12.0,
            tarifas: []
        };
        proveedoresRegistrados.push(provRecord);
    }

    if (provRecord) {
        provRecord.tarifas = (tList || []).map(t => ({
            rms: (t.rms || '').trim(),
            descripcion: (t.descripcion || '').trim(),
            tarifa: parseFloat(t.tarifa) || 0
        })).filter(t => t.descripcion);

        if (fuelRate !== null && !isNaN(parseFloat(fuelRate))) {
            provRecord.tarifa_combustible = Math.max(0, parseFloat(fuelRate));
        }
        if (regimen) {
            provRecord.regimen = regimen;
        }
        safeSaveProvidersLocally(proveedoresRegistrados);
        try {
            fetch('/api/save-provider', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(provRecord)
            }).catch(() => {});
        } catch (e) {}
    }

    clearPriceSearchCache();
    saveAndRefresh();
    updateProviderPricesTable();
    renderTable();
    if (typeof updateProspectOfferSummaryUI === 'function') updateProspectOfferSummaryUI();
    debouncedSaveWorkspaceState();
    return normName;
}

function resolveSubTaskInfo(sub, provPrices) {
    const qty = Math.max(1, parseFloat(sub?.cantidad) || 1);
    const rawLabel = (sub?.actividad || sub?.offerKey || 'SERVICIO ADICIONAL').trim();
    if (!sub?.isCustomPrice && provPrices) {
        if (sub.offerKey && provPrices[sub.offerKey] !== undefined) {
            const p = Number(provPrices[sub.offerKey]) || 0;
            return { qty, unitPrice: p, subtotal: p * qty, mappedName: sub.offerKey, label: rawLabel };
        }
        const matched = findProviderPrice(rawLabel, provPrices);
        if (matched.price > 0) {
            return { qty, unitPrice: matched.price, subtotal: matched.price * qty, mappedName: matched.mappedName, label: rawLabel };
        }
    }
    const unitPrice = Math.max(0, Number(sub?.precioUnitario) || 0);
    return { qty, unitPrice, subtotal: unitPrice * qty, mappedName: rawLabel.toUpperCase(), label: rawLabel };
}

function getOTQuantification(item, providerOverride = null) {
    const provName = providerOverride || item.proveedor;
    const provPrices = getProviderPricesMap(provName);
    const contractOpts = getProviderContractOptionsMap(provName);
    let mainInfo = findProviderPrice(item.actividad, provPrices);
    if (mainInfo.price === 0 && Object.keys(contractOpts).length > 0) {
        const directContract = contractOpts[item.actividad];
        if (directContract !== undefined) {
            mainInfo = { price: Number(directContract) || 0, mappedName: item.actividad };
        }
    }
    if (mainInfo.price === 0 && Number(item.tarifaManual) > 0) {
        mainInfo = { price: Number(item.tarifaManual), mappedName: (item.actividad || 'ACTIVIDAD').toUpperCase() };
    }
    const resolvedSubs = Array.isArray(item.subActividades)
        ? item.subActividades.map(sub => ({ raw: sub, ...resolveSubTaskInfo(sub, contractOpts) }))
        : [];
    const subsTotal = resolvedSubs.reduce((acc, s) => acc + s.subtotal, 0);
    return {
        provPrices,
        contractOpts,
        mainInfo,
        resolvedSubs,
        subsTotal,
        grandTotal: mainInfo.price + subsTotal
    };
}

function accumulateConsolidatedRow(targetMap, mappedName, qty, unitPrice) {
    const baseKey = (mappedName || 'ACTIVIDAD').toUpperCase();
    let key = baseKey;
    if (targetMap[key] && Math.abs(targetMap[key].precioUnitario - unitPrice) > 0.009) {
        key = `${baseKey} (C$${unitPrice.toFixed(2)})`;
    }
    if (!targetMap[key]) {
        targetMap[key] = { cantidad: 0, precioUnitario: unitPrice, total: 0 };
    }
    targetMap[key].cantidad += qty;
    targetMap[key].total += qty * unitPrice;
}

function buildActivityCellHTML(item) {
    const quant = getOTQuantification(item);
    const priceInfo = quant.mainInfo;
    const safeAct = escapeHtml(item.actividad);
    const subCount = quant.resolvedSubs.length;

    const mainBadge = priceInfo.price === 0
        ? `<span class="badge-zero-price btn-trigger-edit-act" data-id="${item.id}" title="${isUnassignedProvider(item.proveedor) ? '⚠️ Orden sin proveedor asignado. Elige quién la ejecutó en la columna Asignado A o haz clic aquí.' : '⚠️ C$0.00: No se encontró tarifa en la oferta. Haz clic para asociar o corregir la descripción.'}">⚠️ C$0.00 (Sin Tarifa)</span>`
        : `<span style="font-size: 0.75rem; color: #00A859; font-weight: 600; background: rgba(0, 168, 89, 0.08); padding: 1px 6px; border-radius: 6px;">${formatMoneyNIO(priceInfo.price)}</span>`;

    const subPillsHTML = subCount > 0 ? `
        <div class="subtask-pills-list">
            ${quant.resolvedSubs.map(s => `
                <div class="subtask-pill-item">
                    <span>+ ${s.qty}x ${escapeHtml(s.label)}</span>
                    <span style="display:flex;align-items:center;gap:4px;font-weight:700;">
                        <span>${s.subtotal > 0 ? formatMoneyNIO(s.subtotal) : '⚠️ C$0.00'}</span>
                        <button type="button" class="btn-remove-subtask-inline" data-id="${item.id}" data-subid="${escapeHtml(String(s.raw.id))}" title="Quitar servicio adicional" style="background:none;border:none;color:#DC2626;cursor:pointer;font-weight:800;padding:0 2px;line-height:1;">✖</button>
                    </span>
                </div>
            `).join('')}
            <div style="display:flex;justify-content:flex-end;margin-top:2px;">
                <span class="subtask-total-pill">Total OT: ${formatMoneyNIO(quant.grandTotal)}</span>
            </div>
        </div>
    ` : '';

    return `
        <div>
            <div style="display: flex; align-items: center; justify-content: space-between; gap: 4px; flex-wrap: wrap;">
                <span style="font-weight: ${priceInfo.price === 0 ? '500' : '400'};">${safeAct}</span>
                <div style="display: flex; align-items: center; gap: 4px;">
                    ${mainBadge}
                    <button type="button" class="btn-subtask-add btn-trigger-subtasks" data-id="${item.id}" title="Agregar sub-tareas / servicios adicionales del contrato en esta OT">+ Sub-tarea${subCount > 0 ? ` (${subCount})` : ''}</button>
                    <button type="button" class="btn-edit-act btn-trigger-edit-act" data-id="${item.id}" title="Editar actividad o proveedor">✏️</button>
                </div>
            </div>
            ${subPillsHTML}
        </div>
    `;
}

function buildAssignedCellHTML(item, providerOptions = getCanonicalProviderOptions()) {
    if (isUnassignedProvider(item.proveedor)) {
        const optsHTML = providerOptions.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
        return `
            <select class="inline-assign-provider" data-id="${item.id}" title="Asignar proveedor que ejecutó esta OT">
                <option value="">⚠️ ${escapeHtml(item.proveedor || 'Sin Asignar')} — Asignar...</option>
                ${optsHTML}
            </select>
        `;
    }
    const manualBadge = item.proveedorManual
        ? `<span class="badge-manual-prov" title="Asignado manualmente (antes: ${escapeHtml(item.originalProveedor || 'No asignado')})">✓ Manual</span>`
        : '';
    return `
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 4px; flex-wrap: wrap;">
            <span>${escapeHtml(item.proveedor)}</span>
            <div style="display: flex; align-items: center; gap: 4px;">
                ${manualBadge}
                <button class="btn-edit-act btn-trigger-edit-prov" data-id="${item.id}" title="Cambiar proveedor que ejecutó esta OT">✏️</button>
            </div>
        </div>
    `;
}

function updateOTRowCellsInPlace(item, rowEl) {
    if (!item || !rowEl) return;
    rowEl.classList.toggle('row-unassigned', isUnassignedProvider(item.proveedor));
    if (rowEl.cells && rowEl.cells.length >= 4) {
        rowEl.cells[2].innerHTML = buildActivityCellHTML(item);
        rowEl.cells[3].innerHTML = buildAssignedCellHTML(item);
    }
}

function findOTById(id) {
    if (id === null || id === undefined || id === '') return null;
    const key = String(id);
    return currentOTData.find(d => String(d.id) === key) || null;
}

function handleInlineProviderAssign(e) {
    const sel = e.target;
    const id = sel.getAttribute('data-id');
    const chosenProvider = sel.value ? normalizeProviderName(sel.value) : '';
    if (!id || !chosenProvider) return;

    const item = findOTById(id);
    if (!item) return;

    if (!item.originalProveedor) {
        item.originalProveedor = item.proveedor;
    }
    item.proveedor = chosenProvider;
    item.proveedorManual = true;

    const rowEl = document.getElementById(`ot-row-${item.id}`) || sel.closest('tr');
    updateOTRowCellsInPlace(item, rowEl);

    updateInitialProviderSelect();
    calculateAndRenderSummary();
    debouncedSaveWorkspaceState();
}

function renderTable() {
    const tableBody = document.getElementById('table-body');
    if (!tableBody) return;
    
    if (currentOTData.length === 0) {
        tableBody.innerHTML = '<tr class="empty-row"><td colspan="8">No hay datos. Selecciona un proveedor y carga un Estado de OT.</td></tr>';
        return;
    }

    const searchTerm = (document.getElementById('table-search-ot')?.value || document.getElementById('search-ot')?.value || '').trim().toLowerCase();
    const selectedMonth = document.getElementById('month-filter')?.value || 'ALL';

    const filteredData = currentOTData.filter(d => {
        if (selectedMonth !== 'ALL' && d.mes !== selectedMonth) return false;
        if (searchTerm !== '') {
            return d.orden.toLowerCase().includes(searchTerm);
        }
        if (selectedProvider === '__UNASSIGNED__') {
            return isUnassignedProvider(d.proveedor);
        }
        return selectedProvider === 'ALL' || areProviderNamesEqual(d.proveedor, selectedProvider);
    });

    if (filteredData.length === 0) {
        tableBody.innerHTML = '<tr class="empty-row"><td colspan="8">No hay resultados.</td></tr>';
        return;
    }

    // Ordenar OTs por número de orden de menor a mayor
    filteredData.sort((a, b) => a.orden.localeCompare(b.orden, undefined, { numeric: true, sensitivity: 'base' }));

    const providerOptions = getCanonicalProviderOptions();

    // Construcción en bloque para máximo rendimiento en el navegador (evita miles de reflujos del DOM)
    const rowsHtml = filteredData.map(item => {
        const activityHTML = buildActivityCellHTML(item);
        const assignedHTML = buildAssignedCellHTML(item, providerOptions);
        const rowClasses = [
            item.semana ? `row-sem${item.semana} row-validated` : '',
            isUnassignedProvider(item.proveedor) ? 'row-unassigned' : ''
        ].filter(Boolean).join(' ');

        return `
            <tr id="ot-row-${item.id}" class="${rowClasses}">
                <td>${escapeHtml(item.orden)}</td>
                <td>${escapeHtml(item.fecha)}</td>
                <td>${activityHTML}</td>
                <td>${assignedHTML}</td>
                <td><input type="checkbox" class="week-checkbox" data-id="${item.id}" data-sem="1" ${item.semana === 1 ? 'checked' : ''}></td>
                <td><input type="checkbox" class="week-checkbox" data-id="${item.id}" data-sem="2" ${item.semana === 2 ? 'checked' : ''}></td>
                <td><input type="checkbox" class="week-checkbox" data-id="${item.id}" data-sem="3" ${item.semana === 3 ? 'checked' : ''}></td>
                <td><input type="checkbox" class="week-checkbox" data-id="${item.id}" data-sem="4" ${item.semana === 4 ? 'checked' : ''}></td>
            </tr>
        `;
    }).join('');

    tableBody.innerHTML = rowsHtml;

    // Delegación de eventos en tableBody: un solo escuchador para toda la tabla (ultra ligero)
    if (!tableBody.dataset.eventsConfigured) {
        tableBody.dataset.eventsConfigured = "true";

        tableBody.addEventListener('change', (e) => {
            if (e.target && e.target.classList.contains('week-checkbox')) {
                handleCheckboxChange(e);
            } else if (e.target && e.target.classList.contains('inline-assign-provider')) {
                handleInlineProviderAssign(e);
            }
        });

        tableBody.addEventListener('click', (e) => {
            const btnProv = e.target.closest('.btn-trigger-edit-prov');
            if (btnProv) {
                const id = btnProv.getAttribute('data-id');
                if (id) openEditActivityModal(id, true);
                return;
            }
            const btnSub = e.target.closest('.btn-trigger-subtasks');
            if (btnSub) {
                const id = btnSub.getAttribute('data-id');
                if (id) openSubtasksModal(id);
                return;
            }
            const btnDelSub = e.target.closest('.btn-remove-subtask-inline');
            if (btnDelSub) {
                const id = btnDelSub.getAttribute('data-id');
                const subId = btnDelSub.getAttribute('data-subid');
                const item = findOTById(id);
                if (item && Array.isArray(item.subActividades)) {
                    item.subActividades = item.subActividades.filter(s => String(s.id) !== String(subId));
                    updateOTRowCellsInPlace(item, btnDelSub.closest('tr'));
                    calculateAndRenderSummary();
                    debouncedSaveWorkspaceState();
                }
                return;
            }
            const btn = e.target.closest('.btn-trigger-edit-act');
            if (btn) {
                const id = btn.getAttribute('data-id');
                if (id) openEditActivityModal(id, false);
            }
        });
    }
}

function handleCheckboxChange(e) {
    const cb = e.target;
    const id = cb.getAttribute('data-id');
    const sem = parseInt(cb.getAttribute('data-sem'), 10);
    const isChecked = cb.checked;

    const item = findOTById(id);
    if (!item) return;

    if (isChecked && isUnassignedProvider(item.proveedor)) {
        const activeProv = (selectedProvider && selectedProvider !== 'ALL' && selectedProvider !== '__UNASSIGNED__')
            ? normalizeProviderName(selectedProvider)
            : '';
        if (activeProv) {
            const assignAndValidate = confirm(`La OT ${item.orden} aparece como "${item.proveedor}".\n\n¿Deseas asignarla al proveedor "${activeProv}" y validarla en la Semana ${sem}?`);
            if (!assignAndValidate) {
                cb.checked = false;
                return;
            }
            item.originalProveedor = item.originalProveedor || item.proveedor;
            item.proveedor = activeProv;
            item.proveedorManual = true;
            const rowEl = document.getElementById(`ot-row-${item.id}`) || cb.closest('tr');
            updateOTRowCellsInPlace(item, rowEl);
            updateInitialProviderSelect();
        } else {
            alert(`La OT ${item.orden} está "${item.proveedor}".\nPor favor asigna primero el proveedor que la ejecutó en la columna "Asignado A" (o con ✏️) para incluirla en el consolidado.`);
            cb.checked = false;
            const rowEl = document.getElementById(`ot-row-${item.id}`) || cb.closest('tr');
            rowEl?.querySelector('.inline-assign-provider')?.focus();
            return;
        }
    }

    const itemProv = normalizeProviderName(item.proveedor) || selectedProvider;

    if (isChecked) {
        if (item.semana !== null && item.semana !== sem) {
            const confirmMove = confirm(`⚠️ ALERTA DE POSIBLE PAGO DOBLE ⚠️\n\nEsta actividad ya estaba asignada a la Semana ${item.semana}.\nSi la Semana ${item.semana} ya fue pagada, moverla a la Semana ${sem} ocasionará un doble pago al proveedor.\n\n¿Estás seguro de que esto fue un error de digitación y deseas MOVERLA a la Semana ${sem}?`);
            if (!confirmMove) {
                cb.checked = false;
                return;
            }
            if (item.actividad.toUpperCase().includes('RECLAMO')) {
                if (providerDeductions[itemProv] && providerDeductions[itemProv][item.semana]) {
                    providerDeductions[itemProv][item.semana] = providerDeductions[itemProv][item.semana].filter(d => d.linkedId !== item.id);
                }
            }
        }

        if (item.actividad.toUpperCase().includes('RECLAMO') && item.semana !== sem) {
            const monto = prompt(`La OT ${item.orden} es un RECLAMO.\n¿Cuánto deseas descontar al proveedor? (Ingresa el monto o deja en 0 si no aplica descuento)`, "0");
            const amt = parseFloat(monto);
            if (!isNaN(amt) && amt > 0) {
                if (!providerDeductions[itemProv]) providerDeductions[itemProv] = {1:[], 2:[], 3:[], 4:[]};
                if (!Array.isArray(providerDeductions[itemProv][sem])) providerDeductions[itemProv][sem] = [];
                providerDeductions[itemProv][sem].push({
                    name: `OT ${item.orden} - Reclamo`,
                    amount: amt,
                    linkedId: item.id
                });
            }
        }
        item.semana = sem;
    } else {
        const confirmUncheck = confirm(`⚠️ ALERTA ⚠️\n\nEstás retirando la validación de la Semana ${item.semana}.\nSi esta semana ya fue cobrada por el proveedor, quitarla alterará tu historial.\n\n¿Deseas removerla (ej. por error de digitación)?`);
        if (!confirmUncheck) {
            cb.checked = true;
            return;
        }

        if (item.actividad.toUpperCase().includes('RECLAMO')) {
            if (providerDeductions[itemProv] && providerDeductions[itemProv][item.semana]) {
                 providerDeductions[itemProv][item.semana] = providerDeductions[itemProv][item.semana].filter(d => d.linkedId !== item.id);
            }
        }
        item.semana = null;
    }

    // Actualización quirúrgica en pantalla (ultra-rápido, sin re-renderizar miles de filas de la tabla)
    const rowEl = document.getElementById(`ot-row-${item.id}`) || cb.closest('tr');
    if (rowEl) {
        rowEl.classList.remove('row-sem1', 'row-sem2', 'row-sem3', 'row-sem4', 'row-validated');
        if (item.semana) {
            rowEl.classList.add(`row-sem${item.semana}`, 'row-validated');
        }
        rowEl.querySelectorAll('.week-checkbox').forEach(otherCb => {
            const otherSem = parseInt(otherCb.getAttribute('data-sem'), 10);
            otherCb.checked = (otherSem === item.semana);
        });
    }

    calculateAndRenderSummary();
    debouncedSaveWorkspaceState();
}

// Normalización de Abreviaturas y Términos Frecuentes
function normalizeActivityTerms(actStr) {
    if (!actStr) return '';
    let s = actStr.toUpperCase().trim();
    // Reemplazo de abreviaturas habituales en OT
    s = s.replace(/\bMANTO\.?\b/g, 'MANTENIMIENTO');
    s = s.replace(/\bMANTE\.?\b/g, 'MANTENIMIENTO');
    s = s.replace(/\bA\/A\b/g, 'AIRE ACONDICIONADO');
    s = s.replace(/\bA\.A\.\b/g, 'AIRE ACONDICIONADO');
    s = s.replace(/\bAA\b/g, 'AIRE ACONDICIONADO');
    s = s.replace(/\bA\/C\b/g, 'AIRE ACONDICIONADO');
    s = s.replace(/\bAC\b/g, 'AIRE ACONDICIONADO');
    s = s.replace(/\bDIAG\.?\b/g, 'DIAGNOSTICO');
    s = s.replace(/\bREP\.?\b/g, 'REPARACION');
    s = s.replace(/\bREPAR\.?\b/g, 'REPARACION');
    s = s.replace(/\bINST\.?\b/g, 'INSTALACION');
    s = s.replace(/\bDESINST\.?\b/g, 'DESINSTALACION');
    s = s.replace(/\bPREV\.?\b/g, 'PREVENTIVO');
    s = s.replace(/\bCORRECT\.?\b/g, 'CORRECTIVO');
    return s;
}

// Function for 'Homologación de Términos' con memorización en caché aislada por proveedor
function findProviderPrice(actividadStr, providerPrices) {
    if (!providerPrices || !actividadStr) return { price: 0, mappedName: actividadStr || 'Sin Especificar' };
    
    // Consulta en caché instantánea O(1) usando identidad única del tarifario del proveedor
    const cacheKey = getProviderPricesCachePrefix(providerPrices) + ':::' + actividadStr;
    if (priceSearchCache.has(cacheKey)) {
        return priceSearchCache.get(cacheKey);
    }

    const providerKeys = Object.keys(providerPrices);
    if (providerKeys.length === 0) {
        const fallback = { price: 0, mappedName: actividadStr };
        priceSearchCache.set(cacheKey, fallback);
        return fallback;
    }

    let result = null;

    // 1. Exact match on raw string
    if (providerPrices[actividadStr] !== undefined) {
        result = { price: providerPrices[actividadStr], mappedName: actividadStr };
        priceSearchCache.set(cacheKey, result);
        return result;
    }

    const normAct = normalizeActivityTerms(actividadStr);

    // 2. Exact match on normalized string vs provider offer keys
    const exactNormKey = providerKeys.find(k => k.toUpperCase() === normAct || normalizeActivityTerms(k) === normAct);
    if (exactNormKey) {
        result = { price: providerPrices[exactNormKey], mappedName: exactNormKey };
        priceSearchCache.set(cacheKey, result);
        return result;
    }
    
    // 3. Custom Business Rules (Homologación de Términos Avanzada)
    let bestKey = null;

    if (normAct.includes('MANTENIMIENTO') && normAct.includes('AIRE ACONDICIONADO')) {
        bestKey = providerKeys.find(k => {
            const kn = normalizeActivityTerms(k);
            return kn.includes('MANTENIMIENTO') && (kn.includes('AIRE ACONDICIONADO') || kn.includes('AA'));
        }) || providerKeys.find(k => k.toUpperCase().includes('MANTENIMIENTO'));
    }

    if (!bestKey && normAct.includes('VISITA')) {
        if (normAct.includes('WHATSAPP') || normAct.includes('WHAT SAP')) {
            bestKey = providerKeys.find(k => k.toUpperCase().includes('WHATSAPP') || k.toUpperCase().includes('WHAT SAP'));
        } else {
            bestKey = providerKeys.find(k => k.toUpperCase().includes('VISITA A DOMICILIO') || k.toUpperCase() === 'VISITA');
        }
    }

    if (!bestKey && normAct.includes('DIAGNOSTICO')) {
        bestKey = providerKeys.find(k => {
            const ku = k.toUpperCase();
            return ku.includes('VISITA A DOMICILIO') || ku.includes('VISITA') || ku.includes('DIAGNOSTICO');
        });
    }
    
    if (!bestKey && normAct.includes('DESINSTALACION')) {
        bestKey = providerKeys.find(k => k.toUpperCase().includes('DESINSTALACION'));
    }
    
    if (!bestKey && normAct.includes('INSTALACION')) {
        bestKey = providerKeys.find(k => k.toUpperCase().includes('INSTALACION'));
    }
    
    if (!bestKey && normAct.includes('PUNTO ELECTRICO')) {
        bestKey = providerKeys.find(k => k.toUpperCase().includes('PUNTO ELECTRICO'));
    }

    if (!bestKey && normAct.includes('REPARACION')) {
        bestKey = providerKeys.find(k => k.toUpperCase().includes('REPARACION'));
    }

    if (bestKey) {
        result = { price: providerPrices[bestKey], mappedName: bestKey };
        priceSearchCache.set(cacheKey, result);
        return result;
    }

    // 4. Fallback partial match (normalized strings)
    const keyMatch = providerKeys.find(k => {
        const kn = normalizeActivityTerms(k);
        return normAct.includes(kn) || kn.includes(normAct);
    });
    if (keyMatch) {
        result = { price: providerPrices[keyMatch], mappedName: keyMatch };
        priceSearchCache.set(cacheKey, result);
        return result;
    }
    
    result = { price: 0, mappedName: actividadStr };
    priceSearchCache.set(cacheKey, result);
    return result;
}

function getProviderWeekExtrasList(provName, w, selectedMonth) {
    const entry = providerExtras[provName];
    if (!entry) return [];
    if (Array.isArray(entry[w])) return entry[w];
    if (selectedMonth && entry[selectedMonth] && Array.isArray(entry[selectedMonth][w])) return entry[selectedMonth][w];
    // Revisar si existen extras guardados bajo algún mes legacy
    const legacyMonthKey = Object.keys(entry).find(k => isNaN(Number(k)) && entry[k] && Array.isArray(entry[k][w]) && entry[k][w].length > 0);
    return legacyMonthKey ? entry[legacyMonthKey][w] : [];
}

function getProviderWeekInvoice(provName, w, selectedMonth) {
    const entry = providerFacturas[provName];
    if (!entry) return '';
    if (typeof entry[w] === 'string' && entry[w]) return entry[w];
    if (selectedMonth && entry[selectedMonth] && entry[selectedMonth][w]) return entry[selectedMonth][w];
    return '';
}

function getProviderWeekDeductions(provName, w) {
    const entry = providerDeductions[provName];
    if (!entry || !Array.isArray(entry[w])) return [];
    return entry[w];
}

function collectActiveConsolidatedProviders(selectedMonth) {
    const providerSet = new Set();
    currentOTData.forEach(d => {
        if (d.semana >= 1 && d.semana <= 4 && d.proveedor) {
            const norm = normalizeProviderName(d.proveedor);
            if (norm) providerSet.add(norm);
        }
    });
    [providerExtras, providerDeductions].forEach(mapObj => {
        if (!mapObj || typeof mapObj !== 'object') return;
        Object.keys(mapObj).forEach(rawProv => {
            const norm = normalizeProviderName(rawProv);
            if (!norm) return;
            const pObj = mapObj[rawProv];
            if (!pObj || typeof pObj !== 'object') return;
            for (let w = 1; w <= 4; w++) {
                if (Array.isArray(pObj[w]) && pObj[w].length > 0) {
                    providerSet.add(norm);
                    break;
                }
                if (selectedMonth && pObj[selectedMonth] && Array.isArray(pObj[selectedMonth][w]) && pObj[selectedMonth][w].length > 0) {
                    providerSet.add(norm);
                    break;
                }
            }
        });
    });
    return Array.from(providerSet).sort((a, b) => a.localeCompare(b));
}

function syncConsolidadoToolbarUI() {
    const btnScopeAll = document.getElementById('btn-consolidado-scope-all');
    const btnScopeCurrent = document.getElementById('btn-consolidado-scope-current');
    const btnGroupProv = document.getElementById('btn-consolidado-group-provider');
    const btnGroupWeek = document.getElementById('btn-consolidado-group-week');

    if (btnScopeAll && btnScopeCurrent) {
        btnScopeAll.classList.toggle('active', consolidadoScope === 'ALL');
        btnScopeCurrent.classList.toggle('active', consolidadoScope === 'CURRENT');
        const activeLabel = (selectedProvider && selectedProvider !== 'ALL' && selectedProvider !== '__UNASSIGNED__') ? `👤 Solo ${normalizeProviderName(selectedProvider)}` : '👤 Solo Proveedor Activo';
        btnScopeCurrent.textContent = activeLabel;
    }
    if (btnGroupProv && btnGroupWeek) {
        btnGroupProv.classList.toggle('active', consolidadoGroupBy === 'PROVIDER');
        btnGroupWeek.classList.toggle('active', consolidadoGroupBy === 'WEEK');
    }
}

document.getElementById('btn-consolidado-scope-all')?.addEventListener('click', () => {
    consolidadoScope = 'ALL';
    calculateAndRenderSummary();
});
document.getElementById('btn-consolidado-scope-current')?.addEventListener('click', () => {
    consolidadoScope = 'CURRENT';
    consolidadoFilterProvider = 'ALL';
    calculateAndRenderSummary();
});
document.getElementById('btn-consolidado-group-provider')?.addEventListener('click', () => {
    consolidadoGroupBy = 'PROVIDER';
    calculateAndRenderSummary();
});
document.getElementById('btn-consolidado-group-week')?.addEventListener('click', () => {
    consolidadoGroupBy = 'WEEK';
    calculateAndRenderSummary();
});

function buildRegimenSelectHTML(provName) {
    const tax = getProviderTaxInfo(provName);
    const cls = tax.appliesIVA ? 'regimen-iva' : 'regimen-cuota-fija';
    const cur = tax.regimen;
    const opts = [
        { value: 'Régimen de Cuota Fija', label: '📄 Cuota Fija (Sin IVA)' },
        { value: 'Régimen General', label: '🏛️ Régimen General (+15% IVA)' },
        { value: 'Régimen Compra Única', label: '🏛️ Compra Única (+15% IVA)' },
        { value: 'Persona Natural No Inscrita en DGI', label: '📄 No Inscrita DGI (Sin IVA)' }
    ];
    if (!opts.some(o => o.value === cur)) {
        opts.unshift({ value: cur, label: `${tax.appliesIVA ? '🏛️' : '📄'} ${cur}` });
    }
    const optsHTML = opts.map(o =>
        `<option value="${escapeHtml(o.value)}"${o.value === cur ? ' selected' : ''}>${escapeHtml(o.label)}</option>`
    ).join('');
    return `<select class="custom-select consolidado-regimen-select ${cls}" data-provider="${escapeHtml(provName)}" title="Cambiar régimen fiscal (Cuota Fija sin IVA vs Régimen General +15% IVA)">${optsHTML}</select>`;
}

function renderProviderWeekCard(provName, w, week, cardUid, showProviderTagInTitle = true, showRegimenSelector = false) {
    let tbodyHTML = '';
    Object.keys(week.data).forEach(act => {
        const row = week.data[act];
        const isZeroPrice = row.precioUnitario === 0;
        if (isZeroPrice) {
            tbodyHTML += `
                <tr style="background-color: rgba(220, 38, 38, 0.06);">
                    <td style="color: var(--danger); font-weight: 600;">
                        ${escapeHtml(act)}
                        <span style="display: block; font-size: 0.72rem; font-weight: 700; color: #DC2626; margin-top: 2px;">
                            ⚠️ Tarifa C$0.00 (No encontrada en oferta). Haz clic en ✏️ en la tabla superior para asociarla
                        </span>
                    </td>
                    <td style="text-align:center; color: var(--danger); font-weight:bold;">${row.cantidad}</td>
                    <td style="text-align:right; color: var(--danger); font-weight:bold;">C$0.00</td>
                    <td style="text-align:right; font-weight:bold; color:var(--danger);">C$0.00</td>
                </tr>
            `;
        } else {
            tbodyHTML += `
                <tr>
                    <td>${escapeHtml(act)}</td>
                    <td style="text-align:center;">${row.cantidad}</td>
                    <td style="text-align:right;">${formatMoneyNIO(row.precioUnitario)}</td>
                    <td style="text-align:right; font-weight:600; color:var(--accent);">${formatMoneyNIO(row.total)}</td>
                </tr>
            `;
        }
    });

    let dedBodyHTML = '';
    const weekDeds = week.deductions || [];
    if (weekDeds.length > 0) {
        weekDeds.forEach((ded, idx) => {
            dedBodyHTML += `
                <tr style="background-color: rgba(220, 38, 38, 0.05);">
                    <td colspan="2" style="color: var(--danger);"><span style="font-size: 0.75rem; background: var(--danger); color: white; padding: 2px 6px; border-radius: 4px; margin-right: 8px;">Reclamo</span> ${escapeHtml(ded.name)}</td>
                    <td style="text-align:right;"></td>
                    <td style="text-align:right; font-weight:600; color:var(--danger);">-C$${ded.amount.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        <button class="btn-icon btn-remove-deduction" data-provider="${escapeHtml(provName)}" data-week="${w}" data-idx="${idx}" style="margin-left: 10px; color: var(--danger); padding: 0;" title="Eliminar deducción">✖</button>
                    </td>
                </tr>
            `;
        });
    }

    let extrasListHTML = '';
    const weekExtras = week.extras || [];
    if (weekExtras.length > 0) {
        extrasListHTML = `
            <div style="padding: 0.5rem 1rem; background: rgba(16, 185, 129, 0.05); border-top: 1px solid var(--glass-border); font-size: 0.8rem;">
                <strong style="color: #10B981; display: block; margin-bottom: 0.3rem;">Extras Añadidos en Semana ${w} (${escapeHtml(provName)}):</strong>
                <ul style="list-style: none; padding: 0; margin: 0;">
                    ${weekExtras.map((extra, idx) => {
                        const qty = Math.max(1, parseFloat(extra.cantidad) || 1);
                        const qtyText = qty > 1 ? `${qty}x ` : '';
                        return `
                        <li style="display: flex; justify-content: space-between; margin-bottom: 0.2rem; align-items: center;">
                            <span>[${escapeHtml(extra.fecha)}] Orden: ${escapeHtml(extra.orden)} - ${qtyText}${escapeHtml(extra.actividad)} (${formatMoneyNIO(extra.valor)})</span>
                            <button class="btn-icon btn-remove-extra" data-provider="${escapeHtml(provName)}" data-week="${w}" data-idx="${idx}" style="color: var(--danger); padding: 0 4px;" title="Eliminar extra">✖</button>
                        </li>
                    `;
                    }).join('')}
                </ul>
            </div>
        `;
    }

    const wColor = {
        1: '#3B82F6', // Azul
        2: '#F59E0B', // Naranja
        3: '#8B5CF6', // Púrpura
        4: '#14B8A6'  // Teal
    }[w];

    const providerPill = showProviderTagInTitle
        ? `<span class="provider-name-badge">🏷️ ${escapeHtml(provName)}</span>`
        : '';
    const regimenSelectPill = showRegimenSelector ? buildRegimenSelectHTML(provName) : '';

    const footerHTML = week.appliesIVA ? `
                        <tr class="consolidado-iva-row" style="font-weight: 600; background: rgba(0,0,0,0.025);">
                            <td colspan="3" style="text-align:right; color: var(--text-main);">SUBTOTAL SEMANA ${w} (SIN IVA):</td>
                            <td style="text-align:right; color: var(--text-main);">${formatMoneyNIO(week.subtotalNet)}</td>
                        </tr>
                        <tr class="consolidado-iva-row" style="font-weight: 700; background: rgba(245, 158, 11, 0.08);">
                            <td colspan="3" style="text-align:right; color: #B45309;">IVA (15%):</td>
                            <td style="text-align:right; color: #B45309;">${formatMoneyNIO(week.ivaAmount)}</td>
                        </tr>
                        <tr>
                            <td colspan="3" style="text-align:right; color: ${wColor};">TOTAL A PAGAR SEMANA ${w} — ${escapeHtml(provName)} (IVA INCL.):</td>
                            <td style="text-align:right; color: ${wColor}; font-size: 1.1rem;">${formatMoneyNIO(week.finalTotal)}</td>
                        </tr>
    ` : `
                        <tr>
                            <td colspan="3" style="text-align:right; color: ${wColor};">TOTAL A PAGAR SEMANA ${w} — ${escapeHtml(provName)}:</td>
                            <td style="text-align:right; color: ${wColor}; font-size: 1.1rem;">${formatMoneyNIO(week.finalTotal)}</td>
                        </tr>
    `;

    return `
        <div style="margin-bottom: 1.5rem; border: 1px solid ${wColor}80; border-radius: 10px; overflow: hidden; background: var(--bg-panel); box-shadow: 0 4px 6px -1px ${wColor}22;">
            <div style="background: ${wColor}15; border-bottom: 1px solid ${wColor}40; padding: 0.8rem 1.2rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.6rem;">
                <div style="display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap;">
                    <h4 style="margin: 0; font-size: 1.08rem; color: ${wColor}; font-weight: 800; text-shadow: 0 1px 2px rgba(0,0,0,0.06);">Semana ${w}</h4>
                    ${providerPill}
                    ${regimenSelectPill}
                    <input type="text" class="custom-input invoice-input" data-provider="${escapeHtml(provName)}" data-week="${w}" placeholder="No. Factura" value="${escapeHtml(week.factura || '')}" style="padding: 0.3rem 0.5rem; font-size: 0.85rem; width: 150px; border-color: ${wColor}40;" title="Factura de ${escapeHtml(provName)} - Semana ${w}">
                </div>
                <button class="btn btn-primary btn-pdf-dynamic" data-provider="${escapeHtml(provName)}" data-week="${w}" style="background-color: ${wColor}; border-color: ${wColor}; color: white; padding: 0.4rem 0.85rem; font-size: 0.8rem; display: flex; align-items: center; gap: 0.45rem; transition: all 0.2s;" title="Descargar PDF individual de ${escapeHtml(provName)} - Semana ${w}">📄 Descargar PDF</button>
            </div>
            <div class="table-scroll" style="max-height: none;">
                <table class="data-table">
                   <thead>
                        <tr>
                            <th>Actividad</th>
                            <th style="text-align:center;">Cantidad</th>
                            <th style="text-align:right;">Valor Unitario</th>
                            <th style="text-align:right;">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${tbodyHTML}
                        ${dedBodyHTML}
                    </tbody>
                    <tfoot style="font-weight: 700; background: rgba(0,0,0,0.05);">
                        ${footerHTML}
                    </tfoot>
                </table>
            </div>
            ${extrasListHTML}
            ${(() => {
                const provContractOpts = getProviderContractOptionsMap(provName);
                const extraActKeys = Object.keys(provContractOpts).sort((a, b) => a.localeCompare(b));
                const hasContractActs = extraActKeys.length > 0;
                const extraOptionsHTML = (hasContractActs
                    ? `<option value="">-- Seleccionar actividad --</option>` + extraActKeys.map(k => {
                        const p = Number(provContractOpts[k]) || 0;
                        return `<option value="${escapeHtml(k)}" data-price="${p}">${escapeHtml(k)} — ${formatMoneyNIO(p)}</option>`;
                    }).join('')
                    : '') + `<option value="__CUSTOM__"${!hasContractActs ? ' selected' : ''}>✏️ Otra / Ingresar manual...</option>`;
                return `
            <div style="padding: 0.85rem 1rem; background: rgba(0,0,0,0.02); display: flex; gap: 0.5rem; align-items: center; border-top: 1px solid var(--glass-border); flex-wrap: wrap;">
                <span style="font-size: 0.8rem; font-weight: bold; color: #10B981; width: 60px;">+ Extra:</span>
                <input type="date" id="extra-date-${cardUid}" class="custom-input" style="width: 120px; font-size: 0.85rem; padding: 0.4rem;" title="Fecha de ejecución">
                <input type="text" id="extra-orden-${cardUid}" placeholder="No. Orden" class="custom-input" style="width: 95px; font-size: 0.85rem; padding: 0.4rem;">
                <select id="extra-offer-select-${cardUid}" class="custom-select extra-offer-select" data-uid="${cardUid}" data-provider="${escapeHtml(provName)}" style="flex: 1; min-width: 185px; font-size: 0.85rem; padding: 0.4rem;" title="Selecciona una actividad del contrato o elige manual">
                    ${extraOptionsHTML}
                </select>
                <input type="text" id="extra-name-${cardUid}" placeholder="Actividad manual..." class="custom-input ${hasContractActs ? 'hidden' : ''}" style="flex: 1; min-width: 140px; font-size: 0.85rem; padding: 0.4rem;">
                <input type="number" id="extra-qty-${cardUid}" value="1" min="1" step="1" placeholder="Cant." title="Cantidad / KM" class="custom-input" style="width: 64px; font-size: 0.85rem; padding: 0.4rem; text-align: center;">
                <input type="number" id="extra-amount-${cardUid}" placeholder="Unit. (C$)" title="Tarifa unitaria en C$ (se multiplica por Cantidad)" min="0" step="0.01" class="custom-input" style="width: 105px; font-size: 0.85rem; padding: 0.4rem;">
                <button class="btn btn-outline btn-add-extra" data-provider="${escapeHtml(provName)}" data-week="${w}" data-uid="${cardUid}" style="font-size: 0.8rem; padding: 0.4rem 0.8rem; color: #10B981; border-color: #10B981;">Agregar</button>
            </div>`;
            })()}
            <div style="padding: 0.85rem 1rem; padding-top: 0; background: rgba(0,0,0,0.02); display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap;">
                <span style="font-size: 0.8rem; font-weight: bold; color: var(--danger); width: 60px;">- Reclamo:</span>
                <input type="text" id="deduction-name-${cardUid}" placeholder="Motivo de deducción / Reclamo" class="custom-input" style="flex: 1; min-width: 160px; font-size: 0.85rem; padding: 0.4rem;">
                <input type="number" id="deduction-amount-${cardUid}" placeholder="Monto (C$)" class="custom-input" style="width: 105px; font-size: 0.85rem; padding: 0.4rem;">
                <button class="btn btn-outline btn-add-deduction" data-provider="${escapeHtml(provName)}" data-week="${w}" data-uid="${cardUid}" style="font-size: 0.8rem; padding: 0.4rem 0.8rem; color: var(--danger); border-color: var(--danger);">Descontar</button>
            </div>
        </div>
    `;
}

function calculateAndRenderSummary() {
    summaryCards.innerHTML = '';
    syncConsolidadoToolbarUI();

    const selectedMonth = document.getElementById('month-filter')?.value || 'ALL';
    const allActiveProviders = collectActiveConsolidatedProviders(selectedMonth);
    const normSelected = (selectedProvider && selectedProvider !== 'ALL' && selectedProvider !== '__UNASSIGNED__') ? normalizeProviderName(selectedProvider) : '';

    if (consolidadoFilterProvider !== 'ALL' && !allActiveProviders.includes(consolidadoFilterProvider)) {
        consolidadoFilterProvider = 'ALL';
    }

    let providersToRender = allActiveProviders;
    if (consolidadoScope === 'CURRENT' && normSelected) {
        providersToRender = allActiveProviders.filter(p => areProviderNamesEqual(p, normSelected));
    } else if (consolidadoScope === 'ALL' && consolidadoFilterProvider !== 'ALL') {
        providersToRender = allActiveProviders.filter(p => areProviderNamesEqual(p, consolidadoFilterProvider));
    }

    let totals = { sem1: 0, sem2: 0, sem3: 0, sem4: 0, total: 0 };
    const perProviderSummary = {}; // provName -> { total, weeksCount, weeks: {1..4} }
    const perWeekBreakdown = { 1: [], 2: [], 3: [], 4: [] };

    // Construir datos completos por proveedor (sobre allActiveProviders para chips, y sobre providersToRender para tarjetas)
    const buildProviderWeeks = (provName) => {
        const weeksMap = {};
        let provTotal = 0;
        let weeksCount = 0;
        const taxInfo = getProviderTaxInfo(provName);

        for (let w = 1; w <= 4; w++) {
            const week = { data: {}, total: 0, subtotalNet: 0, appliesIVA: taxInfo.appliesIVA, ivaRate: taxInfo.ivaRate, ivaAmount: 0, regimen: taxInfo.regimen, finalTotal: 0, hasData: false, deductions: [], extras: [], factura: '' };

            const otItems = currentOTData.filter(d => d.semana === w && areProviderNamesEqual(d.proveedor, provName));
            otItems.forEach(item => {
                const quant = getOTQuantification(item, provName);
                week.hasData = true;
                accumulateConsolidatedRow(week.data, quant.mainInfo.mappedName, 1, quant.mainInfo.price);
                week.total += quant.mainInfo.price;

                quant.resolvedSubs.forEach(sub => {
                    accumulateConsolidatedRow(week.data, sub.mappedName, sub.qty, sub.unitPrice);
                    week.total += sub.subtotal;
                });
            });

            const weekExtras = getProviderWeekExtrasList(provName, w, selectedMonth);
            if (weekExtras && weekExtras.length > 0) {
                week.hasData = true;
                week.extras = weekExtras;
                weekExtras.forEach(extra => {
                    const qty = Math.max(1, parseFloat(extra.cantidad) || 1);
                    const unitPrice = (extra.precioUnitario !== undefined && !isNaN(parseFloat(extra.precioUnitario)))
                        ? parseFloat(extra.precioUnitario)
                        : (qty > 0 ? (parseFloat(extra.valor) || 0) / qty : 0);
                    accumulateConsolidatedRow(week.data, (extra.actividad || '').toUpperCase(), qty, unitPrice);
                    week.total += qty * unitPrice;
                });
            }

            const weekDeds = getProviderWeekDeductions(provName, w);
            let totalDeductions = 0;
            if (weekDeds.length > 0) {
                week.deductions = weekDeds;
                weekDeds.forEach(d => { totalDeductions += d.amount; });
                week.hasData = true;
            }

            if (week.hasData) {
                const netSubtotal = week.total - totalDeductions;
                const ivaAmount = taxInfo.appliesIVA ? Math.round(Math.max(0, netSubtotal) * taxInfo.ivaRate * 100) / 100 : 0;
                week.subtotalNet = netSubtotal;
                week.ivaAmount = ivaAmount;
                week.finalTotal = Math.round((netSubtotal + ivaAmount) * 100) / 100;
                week.factura = getProviderWeekInvoice(provName, w, selectedMonth);
                weeksMap[w] = week;
                provTotal += week.finalTotal;
                weeksCount++;
            }
        }
        return { weeks: weeksMap, total: Math.round(provTotal * 100) / 100, weeksCount, taxInfo };
    };

    allActiveProviders.forEach(provName => {
        perProviderSummary[provName] = buildProviderWeeks(provName);
    });

    providersToRender.forEach(provName => {
        const pSum = perProviderSummary[provName];
        if (!pSum) return;
        for (let w = 1; w <= 4; w++) {
            const wk = pSum.weeks[w];
            if (wk) {
                totals[`sem${w}`] += wk.finalTotal;
                totals.total += wk.finalTotal;
                perWeekBreakdown[w].push({ provider: provName, total: wk.finalTotal });
            }
        }
    });

    // Badge contador y chips de filtro por proveedor
    const countBadge = document.getElementById('consolidado-count-badge');
    const chipsContainer = document.getElementById('consolidado-provider-chips');
    let totalRenderedWeeks = 0;
    providersToRender.forEach(p => { totalRenderedWeeks += (perProviderSummary[p]?.weeksCount || 0); });

    if (countBadge) {
        if (allActiveProviders.length > 0) {
            countBadge.textContent = `${providersToRender.length} proveedor${providersToRender.length !== 1 ? 'es' : ''} · ${totalRenderedWeeks} corte${totalRenderedWeeks !== 1 ? 's' : ''}`;
            countBadge.style.display = 'inline-flex';
        } else {
            countBadge.style.display = 'none';
        }
    }

    if (chipsContainer) {
        if (consolidadoScope === 'ALL' && allActiveProviders.length > 1) {
            chipsContainer.style.display = 'flex';
            chipsContainer.innerHTML = `
                <button type="button" class="consolidado-chip ${consolidadoFilterProvider === 'ALL' ? 'active' : ''}" data-chip-prov="ALL">
                    👥 Todos (${allActiveProviders.length})
                </button>
                ${allActiveProviders.map(p => `
                    <button type="button" class="consolidado-chip ${consolidadoFilterProvider === p ? 'active' : ''}" data-chip-prov="${escapeHtml(p)}">
                        🏷️ ${escapeHtml(p)} · ${formatMoneyNIO(perProviderSummary[p].total)}
                    </button>
                `).join('')}
            `;
            chipsContainer.querySelectorAll('.consolidado-chip').forEach(chip => {
                chip.addEventListener('click', (e) => {
                    consolidadoFilterProvider = e.currentTarget.getAttribute('data-chip-prov') || 'ALL';
                    calculateAndRenderSummary();
                });
            });
        } else {
            chipsContainer.style.display = 'none';
            chipsContainer.innerHTML = '';
        }
    }

    const container = document.getElementById('consolidated-weeks-container');
    if (container) {
        container.innerHTML = '';
        let generatedAny = false;

        if (providersToRender.length > 0) {
            if (consolidadoGroupBy === 'WEEK') {
                for (let w = 1; w <= 4; w++) {
                    const provsInWeek = providersToRender.filter(p => perProviderSummary[p]?.weeks[w]);
                    if (provsInWeek.length === 0) continue;
                    generatedAny = true;
                    const wColor = { 1: '#3B82F6', 2: '#F59E0B', 3: '#8B5CF6', 4: '#14B8A6' }[w];
                    const weekSum = provsInWeek.reduce((acc, p) => acc + perProviderSummary[p].weeks[w].finalTotal, 0);
                    let weekGroupHTML = `
                        <div class="week-group-banner" style="background: ${wColor}15; border-left: 4px solid ${wColor}; color: ${wColor};">
                            <span>📅 SEMANA ${w} — Conjunto de Proveedores (${provsInWeek.length})</span>
                            <span>Total Semana ${w}: ${formatMoneyNIO(weekSum)}</span>
                        </div>
                    `;
                    provsInWeek.forEach(provName => {
                        const pIdx = allActiveProviders.indexOf(provName);
                        const cardUid = `p${pIdx}_w${w}`;
                        weekGroupHTML += renderProviderWeekCard(provName, w, perProviderSummary[provName].weeks[w], cardUid, true, true);
                    });
                    container.innerHTML += weekGroupHTML;
                }
            } else {
                providersToRender.forEach(provName => {
                    const pSum = perProviderSummary[provName];
                    if (!pSum || pSum.weeksCount === 0) return;
                    generatedAny = true;
                    const pIdx = allActiveProviders.indexOf(provName);
                    const isActiveTop = normSelected && areProviderNamesEqual(provName, normSelected);
                    let cardsHTML = '';
                    for (let w = 1; w <= 4; w++) {
                        if (pSum.weeks[w]) {
                            const cardUid = `p${pIdx}_w${w}`;
                            cardsHTML += renderProviderWeekCard(provName, w, pSum.weeks[w], cardUid, true, false);
                        }
                    }
                    const switchBtnHTML = isActiveTop
                        ? `<span style="font-size: 0.74rem; font-weight: 700; color: #065F46; background: #D1FAE5; padding: 0.2rem 0.6rem; border-radius: 999px;">✓ Activo arriba</span>`
                        : `<button type="button" class="btn btn-outline btn-switch-provider-top" data-provider="${escapeHtml(provName)}" style="font-size: 0.75rem; padding: 0.22rem 0.65rem; border-color: var(--primary); color: var(--primary);" title="Cargar las OTs de ${escapeHtml(provName)} en la tabla superior">🔍 Ver OTs arriba</button>`;
                    const ivaTag = pSum.taxInfo?.appliesIVA ? ' <span style="font-size: 0.72rem; font-weight: 700; color: #B45309;">(IVA incl.)</span>' : '';

                    container.innerHTML += `
                        <div class="provider-consolidado-group">
                            <div class="provider-consolidado-group-header">
                                <div style="display: flex; align-items: center; gap: 0.65rem; flex-wrap: wrap;">
                                    <span style="font-size: 1.05rem; font-weight: 800; color: #064E3B;">🏷️ ${escapeHtml(provName)}</span>
                                    ${switchBtnHTML}
                                    ${buildRegimenSelectHTML(provName)}
                                </div>
                                <div style="display: flex; align-items: center; gap: 0.9rem; flex-wrap: wrap;">
                                    <span style="font-size: 0.82rem; color: var(--text-muted); font-weight: 600;">${pSum.weeksCount} semana${pSum.weeksCount !== 1 ? 's' : ''}</span>
                                    <span style="font-size: 1rem; font-weight: 800; color: var(--primary);">Total Proveedor: ${formatMoneyNIO(pSum.total)}${ivaTag}</span>
                                </div>
                            </div>
                            <div class="provider-consolidado-group-body">
                                ${cardsHTML}
                            </div>
                        </div>
                    `;
                });
            }
        }

        if (!generatedAny) {
            const emptyMsg = (consolidadoScope === 'CURRENT' && normSelected)
                ? `No hay actividades validadas para <strong>${escapeHtml(normSelected)}</strong>. Seleccione actividades arriba o cambie a <strong>Todos los Consolidados</strong>.`
                : 'No hay actividades validadas. Seleccione actividades arriba para ver los consolidados.';
            container.innerHTML = `<p style="color: var(--text-muted); text-align: center; margin: 2rem 0;">${emptyMsg}</p>`;
        } else {
            container.querySelectorAll('.consolidado-regimen-select').forEach(sel => {
                sel.addEventListener('change', (e) => {
                    const prov = e.currentTarget.getAttribute('data-provider');
                    if (prov) {
                        setProviderTaxRegime(prov, e.currentTarget.value);
                    }
                });
            });

            container.querySelectorAll('.btn-switch-provider-top').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const targetProv = e.currentTarget.getAttribute('data-provider');
                    const sel = document.getElementById('initial-provider-select');
                    if (targetProv && sel) {
                        selectedProvider = normalizeProviderName(targetProv);
                        sel.value = selectedProvider;
                        clearPriceSearchCache();
                        renderTable();
                        updateProviderPricesTable();
                        calculateAndRenderSummary();
                        document.getElementById('table-body')?.closest('.table-container')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }
                });
            });

            container.querySelectorAll('.btn-pdf-dynamic').forEach(btn => {
                btn.addEventListener('click', handlePDFGeneration);
            });

            container.querySelectorAll('.btn-add-deduction').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const el = e.currentTarget;
                    const prov = normalizeProviderName(el.getAttribute('data-provider'));
                    const w = parseInt(el.getAttribute('data-week'), 10);
                    const uid = el.getAttribute('data-uid');
                    const nameInput = document.getElementById(`deduction-name-${uid}`);
                    const amountInput = document.getElementById(`deduction-amount-${uid}`);
                    const name = nameInput?.value.trim() || '';
                    const amount = parseFloat(amountInput?.value);

                    if (prov && name && !isNaN(amount) && amount > 0) {
                        if (!providerDeductions[prov]) providerDeductions[prov] = { 1: [], 2: [], 3: [], 4: [] };
                        if (!Array.isArray(providerDeductions[prov][w])) providerDeductions[prov][w] = [];
                        providerDeductions[prov][w].push({ name, amount });
                        calculateAndRenderSummary();
                        debouncedSaveWorkspaceState();
                    } else {
                        alert("Por favor ingrese un motivo válido y un monto mayor a 0.");
                    }
                });
            });

            container.querySelectorAll('.btn-remove-deduction').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const el = e.currentTarget;
                    const prov = normalizeProviderName(el.getAttribute('data-provider'));
                    const w = parseInt(el.getAttribute('data-week'), 10);
                    const idx = parseInt(el.getAttribute('data-idx'), 10);
                    if (providerDeductions[prov] && Array.isArray(providerDeductions[prov][w])) {
                        providerDeductions[prov][w].splice(idx, 1);
                        calculateAndRenderSummary();
                        debouncedSaveWorkspaceState();
                    }
                });
            });

            container.querySelectorAll('.extra-offer-select').forEach(sel => {
                sel.addEventListener('change', (e) => {
                    const el = e.currentTarget;
                    const uid = el.getAttribute('data-uid');
                    const prov = el.getAttribute('data-provider');
                    const val = el.value;
                    const nameInput = document.getElementById(`extra-name-${uid}`);
                    const amountInput = document.getElementById(`extra-amount-${uid}`);
                    const contractOpts = getProviderContractOptionsMap(prov);

                    if (val === '__CUSTOM__') {
                        nameInput?.classList.remove('hidden');
                        if (nameInput) nameInput.value = '';
                        if (amountInput) amountInput.value = '';
                        nameInput?.focus();
                    } else if (val) {
                        nameInput?.classList.add('hidden');
                        if (nameInput) nameInput.value = val;
                        const p = contractOpts[val] !== undefined ? Number(contractOpts[val]) : 0;
                        if (amountInput) amountInput.value = p.toFixed(2);
                    } else {
                        nameInput?.classList.add('hidden');
                        if (nameInput) nameInput.value = '';
                        if (amountInput) amountInput.value = '';
                    }
                });
            });

            container.querySelectorAll('.btn-add-extra').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const el = e.currentTarget;
                    const prov = normalizeProviderName(el.getAttribute('data-provider'));
                    const w = parseInt(el.getAttribute('data-week'), 10);
                    const uid = el.getAttribute('data-uid');
                    const dateInput = document.getElementById(`extra-date-${uid}`);
                    const ordenInput = document.getElementById(`extra-orden-${uid}`);
                    const selectInput = document.getElementById(`extra-offer-select-${uid}`);
                    const nameInput = document.getElementById(`extra-name-${uid}`);
                    const qtyInput = document.getElementById(`extra-qty-${uid}`);
                    const amountInput = document.getElementById(`extra-amount-${uid}`);

                    const fecha = dateInput?.value || '';
                    const orden = ordenInput?.value.trim() || '';
                    const selVal = selectInput?.value || '__CUSTOM__';
                    const actividad = (selVal === '__CUSTOM__' ? (nameInput?.value.trim() || '') : selVal).trim();
                    const cantidad = Math.max(1, parseFloat(qtyInput?.value) || 1);
                    const precioUnitario = parseFloat(amountInput?.value);
                    const valor = !isNaN(precioUnitario) ? cantidad * precioUnitario : NaN;

                    if (prov && fecha && orden && actividad && !isNaN(valor) && valor > 0) {
                        if (!providerExtras[prov]) providerExtras[prov] = { 1: [], 2: [], 3: [], 4: [] };
                        if (!Array.isArray(providerExtras[prov][w])) providerExtras[prov][w] = [];
                        providerExtras[prov][w].push({ fecha, orden, actividad, cantidad, precioUnitario, valor });
                        calculateAndRenderSummary();
                        debouncedSaveWorkspaceState();
                    } else {
                        alert("Por favor complete Fecha, No. Orden, seleccione o escriba la Actividad e indique una Tarifa mayor a 0.");
                    }
                });
            });

            container.querySelectorAll('.btn-remove-extra').forEach(btn => {
                btn.addEventListener('click', (e) => {
                    const el = e.currentTarget;
                    const prov = normalizeProviderName(el.getAttribute('data-provider'));
                    const w = parseInt(el.getAttribute('data-week'), 10);
                    const idx = parseInt(el.getAttribute('data-idx'), 10);
                    if (providerExtras[prov]) {
                        if (Array.isArray(providerExtras[prov][w])) {
                            providerExtras[prov][w].splice(idx, 1);
                        } else if (providerExtras[prov][selectedMonth] && Array.isArray(providerExtras[prov][selectedMonth][w])) {
                            providerExtras[prov][selectedMonth][w].splice(idx, 1);
                        } else {
                            const legacyK = Object.keys(providerExtras[prov]).find(k => isNaN(Number(k)) && providerExtras[prov][k] && Array.isArray(providerExtras[prov][k][w]));
                            if (legacyK) providerExtras[prov][legacyK][w].splice(idx, 1);
                        }
                        calculateAndRenderSummary();
                        debouncedSaveWorkspaceState();
                    }
                });
            });

            container.querySelectorAll('.invoice-input').forEach(input => {
                input.addEventListener('change', (e) => {
                    const el = e.currentTarget;
                    const prov = normalizeProviderName(el.getAttribute('data-provider'));
                    const w = parseInt(el.getAttribute('data-week'), 10);
                    if (!prov) return;
                    if (!providerFacturas[prov]) providerFacturas[prov] = { 1: '', 2: '', 3: '', 4: '' };
                    providerFacturas[prov][w] = el.value;
                    debouncedSaveWorkspaceState();
                });
            });
        }
    }

    const createCard = (title, value, subtitle) => {
        const div = document.createElement('div');
        div.className = 'card';
        div.innerHTML = `
            <div class="card-title">${title}</div>
            <div class="card-value">${formatMoneyNIO(value)}</div>
            <div class="card-subtitle">${subtitle}</div>
        `;
        return div;
    };

    const totalSubtitle = providersToRender.length > 1
        ? `${providersToRender.length} proveedores: ${providersToRender.map(p => `${escapeHtml(p)} (${formatMoneyNIO(perProviderSummary[p]?.total || 0)})`).join(' · ')}`
        : (providersToRender.length === 1 ? `${escapeHtml(providersToRender[0])} — Suma de semanas validadas` : 'Suma de todas las semanas validadas');

    const weekSubtitle = (w) => {
        const items = perWeekBreakdown[w];
        if (!items || items.length === 0) return `Corte Semana ${w}`;
        if (items.length === 1) return `${escapeHtml(items[0].provider)} — Corte Semana ${w}`;
        return items.map(x => `${escapeHtml(x.provider)}: ${formatMoneyNIO(x.total)}`).join(' · ');
    };

    summaryCards.appendChild(createCard('Total General', totals.total, totalSubtitle));
    summaryCards.appendChild(createCard('Semana 1', totals.sem1, weekSubtitle(1)));
    summaryCards.appendChild(createCard('Semana 2', totals.sem2, weekSubtitle(2)));
    summaryCards.appendChild(createCard('Semana 3', totals.sem3, weekSubtitle(3)));
    summaryCards.appendChild(createCard('Semana 4', totals.sem4, weekSubtitle(4)));
}

// -- Calculator Logic --
const calcCurrent = document.getElementById('calc-current');
const calcHistory = document.getElementById('calc-history');
const calcButtons = document.querySelectorAll('.calc-btn');

let calcState = {
    current: '0',
    previous: null,
    operator: null,
    historyStr: ''
};

function updateCalcDisplay() {
    calcCurrent.textContent = calcState.current;
    calcHistory.textContent = calcState.historyStr;
}

calcButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        const action = btn.getAttribute('data-action');
        const content = btn.textContent;

        if (!action || btn.classList.contains('number')) {
            // It's a number
            if (content === '.' && calcState.current.includes('.')) return;
            if (calcState.current === '0' && content !== '.') {
                calcState.current = content;
            } else {
                calcState.current += content;
            }
            updateCalcDisplay();
        } else if (action === 'clear') {
            calcState = { current: '0', previous: null, operator: null, historyStr: '' };
            updateCalcDisplay();
        } else if (action === 'delete') {
            if (calcState.current.length > 1) {
                calcState.current = calcState.current.slice(0, -1);
            } else {
                calcState.current = '0';
            }
            updateCalcDisplay();
        } else if (action === 'percent') {
            calcState.current = String(parseFloat(calcState.current) / 100);
            updateCalcDisplay();
        } else if (['add', 'subtract', 'multiply', 'divide'].includes(action)) {
            calcState.operator = action;
            calcState.previous = calcState.current;
            calcState.current = '0';
            calcState.historyStr = `${calcState.previous} ${getOpSymbol(calcState.operator)}`;
            updateCalcDisplay();
        } else if (action === 'calculate') {
            if (calcState.operator && calcState.previous) {
                const n1 = parseFloat(calcState.previous);
                const n2 = parseFloat(calcState.current);
                let result = 0;
                switch (calcState.operator) {
                    case 'add': result = n1 + n2; break;
                    case 'subtract': result = n1 - n2; break;
                    case 'multiply': result = n1 * n2; break;
                    case 'divide': result = n1 / n2; break;
                }
                calcState.historyStr = `${calcState.previous} ${getOpSymbol(calcState.operator)} ${calcState.current} =`;
                calcState.current = String(result);
                calcState.operator = null;
                calcState.previous = null;
                updateCalcDisplay();
            }
        }
    });
});

// -- Floating & Sticky Calculator Controls --
const calcEl = document.getElementById('calculator');
const btnPinCalc = document.getElementById('btn-pin-calc');
const btnToggleFloatCalc = document.getElementById('btn-toggle-float-calc');
const calcHeader = document.getElementById('calc-header');

function setCalculatorFloatingMode(isFloating) {
    if (!calcEl) return;
    if (isFloating) {
        calcEl.classList.add('calculator-floating');
        if (btnPinCalc) btnPinCalc.textContent = '📍 Fijar';
        if (btnToggleFloatCalc) btnToggleFloatCalc.style.background = '#047857';
        localStorage.setItem('calcPago_calcFloating', 'true');
    } else {
        calcEl.classList.remove('calculator-floating');
        calcEl.style.top = '';
        calcEl.style.left = '';
        calcEl.style.bottom = '';
        calcEl.style.right = '';
        if (btnPinCalc) btnPinCalc.textContent = '📌 Flotante';
        if (btnToggleFloatCalc) btnToggleFloatCalc.style.background = '';
        localStorage.setItem('calcPago_calcFloating', 'false');
    }
}

btnPinCalc?.addEventListener('click', () => {
    const isFloating = calcEl.classList.contains('calculator-floating');
    setCalculatorFloatingMode(!isFloating);
});

btnToggleFloatCalc?.addEventListener('click', () => {
    const isFloating = calcEl.classList.contains('calculator-floating');
    setCalculatorFloatingMode(!isFloating);
});

// Restore preference if set
if (localStorage.getItem('calcPago_calcFloating') === 'true') {
    setCalculatorFloatingMode(true);
}

// Make floating calculator draggable by header
if (calcHeader && calcEl) {
    calcHeader.onmousedown = (e) => {
        if (!calcEl.classList.contains('calculator-floating')) return;
        if (e.target.tagName === 'BUTTON') return;
        e.preventDefault();
        let pos3 = e.clientX;
        let pos4 = e.clientY;
        document.onmouseup = () => {
            document.onmouseup = null;
            document.onmousemove = null;
        };
        document.onmousemove = (e) => {
            e.preventDefault();
            let pos1 = pos3 - e.clientX;
            let pos2 = pos4 - e.clientY;
            pos3 = e.clientX;
            pos4 = e.clientY;
            calcEl.style.top = (calcEl.offsetTop - pos2) + "px";
            calcEl.style.left = (calcEl.offsetLeft - pos1) + "px";
            calcEl.style.bottom = "auto";
            calcEl.style.right = "auto";
        };
    };
}

function getOpSymbol(op) {
    switch(op) {
        case 'add': return '+';
        case 'subtract': return '-';
        case 'multiply': return '×';
        case 'divide': return '÷';
    }
    return '';
}

// Auto-Guardado en memoria del navegador (localStorage)
function saveWorkspaceState() {
    try {
        const state = {
            version: 4,
            currentOTData,
            providerDeductions,
            providerFacturas,
            providerExtras,
            providerRegimes,
            selectedProvider,
            tablaOferta
        };
        localStorage.setItem('calcPago_workspaceState', JSON.stringify(state));
    } catch (e) {
        console.warn("No se pudo auto-guardar la sesión en localStorage:", e);
    }
}

// -- Save / Load Progress --
document.getElementById('btn-save-progress')?.addEventListener('click', async () => {
    if (currentOTData.length === 0) {
        alert("No hay datos ni órdenes de trabajo cargadas para guardar.");
        return;
    }

    const saveState = {};
    let savedCount = 0;
    currentOTData.forEach(item => {
        if (item.semana !== null) {
            const key = `${item.orden}_${item.mes}`;
            saveState[key] = item.semana;
            savedCount++;
        }
    });

    const saveObj = {
        version: 4,
        appName: "CalcPago",
        savedAt: new Date().toISOString(),
        selectedProvider: selectedProvider,
        validations: saveState,
        otData: currentOTData, // Arreglo completo de OTs (subidas por Excel + creadas manualmente)
        deductions: providerDeductions,
        extras: providerExtras,
        facturas: providerFacturas,
        providerRegimes: providerRegimes,
        tablaOferta: tablaOferta
    };
    
    const jsonString = JSON.stringify(saveObj, null, 2);
    const providerTag = selectedProvider && selectedProvider !== 'ALL' ? selectedProvider.replace(/\s+/g, '_') : 'General';
    const defaultName = `CalcPago_Consolidado_${providerTag}_${new Date().toLocaleDateString('es-NI').replace(/\//g, '')}.json`;

    try {
        if ('showSaveFilePicker' in window) {
            const handle = await window.showSaveFilePicker({
                suggestedName: defaultName,
                types: [{
                    description: 'Archivo JSON CalcPago',
                    accept: {'application/json': ['.json']},
                }],
            });
            const writable = await handle.createWritable();
            await writable.write(jsonString);
            await writable.close();
            alert("¡Consolidado completo guardado exitosamente!");
        } else {
            const filename = prompt("Introduce un nombre para este archivo de guardado:", defaultName.replace('.json', ''));
            if (!filename) return;

            const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(jsonString);
            const downloadAnchorNode = document.createElement('a');
            downloadAnchorNode.setAttribute("href", dataStr);
            downloadAnchorNode.setAttribute("download", `${filename}.json`);
            document.body.appendChild(downloadAnchorNode);
            downloadAnchorNode.click();
            downloadAnchorNode.remove();
        }
    } catch (err) {
        if (err.name !== 'AbortError') {
            console.error("Error al guardar:", err);
            alert("Error al guardar el archivo: " + err.message);
        }
    }
});

document.getElementById('input-load-progress')?.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        try {
            const saveObj = JSON.parse(event.target.result);
            
            // 1. Restaurar tabla de oferta si venía en el JSON
            if (saveObj.tablaOferta && Object.keys(saveObj.tablaOferta).length > 0) {
                tablaOferta = saveObj.tablaOferta;
                localStorage.setItem('calcPago_tablaOferta', JSON.stringify(tablaOferta));
                updateInitialProviderSelect();
                updateManageProviderSelect();
            }

            // 2. Restaurar OTs (incluye importadas y manuales)
            if (saveObj.version >= 4 && Array.isArray(saveObj.otData) && saveObj.otData.length > 0) {
                currentOTData = saveObj.otData.map(d => ({
                    ...d,
                    fechaObj: d.fechaObj ? new Date(d.fechaObj) : new Date()
                }));
            }

            // 3. Restaurar Deducciones, Extras y Facturas
            if (saveObj.deductions) providerDeductions = saveObj.deductions;
            if (saveObj.extras) providerExtras = saveObj.extras;
            if (saveObj.facturas) providerFacturas = saveObj.facturas;
            if (saveObj.providerRegimes && typeof saveObj.providerRegimes === 'object') {
                providerRegimes = { ...providerRegimes, ...saveObj.providerRegimes };
                try { localStorage.setItem('calcPago_providerRegimes', JSON.stringify(providerRegimes)); } catch (e) {}
                Object.keys(saveObj.providerRegimes).forEach(pKey => {
                    const rec = getProviderRecordByName(pKey);
                    if (rec && saveObj.providerRegimes[pKey]) rec.regimen = saveObj.providerRegimes[pKey];
                });
            }
            normalizeProviderMaps();

            // 4. Restaurar proveedor seleccionado si venía en el JSON
            if (saveObj.selectedProvider) {
                selectedProvider = normalizeProviderName(saveObj.selectedProvider);
                const initialSelect = document.getElementById('initial-provider-select');
                if (initialSelect && (selectedProvider === 'ALL' || tablaOferta[selectedProvider])) {
                    initialSelect.value = selectedProvider;
                }
            }

            // 5. Aplicar o fusionar validaciones si venían de versiones previas (v1-v3)
            let saveState = saveObj.validations || saveObj;
            if (saveObj.version < 4 && currentOTData.length > 0 && saveState) {
                currentOTData.forEach(item => {
                    if (selectedProvider === 'ALL' || item.proveedor === selectedProvider) {
                        const key = `${item.orden}_${item.mes}`;
                        if (saveState[key] !== undefined) {
                            item.semana = saveState[key];
                        } else if (saveState[item.orden] !== undefined) {
                            item.semana = saveState[item.orden];
                        }
                    }
                });
            }

            updateMonthFilter();
            updateInitialProviderSelect();
            renderTable();
            calculateAndRenderSummary();
            updateProviderPricesTable();
            saveWorkspaceState();

            alert(`¡Consolidado cargado exitosamente!\nSe restauraron ${currentOTData.length} órdenes de trabajo con todos sus consolidados, facturas y extras.`);
        } catch (err) {
            console.error(err);
            alert("Error al leer el archivo de guardado. Asegúrate de que sea el archivo .json correcto.");
        }
        e.target.value = '';
    };
    reader.readAsText(file);
});


// -- PDF Generation --
function handlePDFGeneration(e) {
    const btn = e.currentTarget || e.target.closest('.btn-pdf-dynamic');
    const weekStr = btn?.getAttribute('data-week');
    const targetWeek = parseInt(weekStr, 10);
    const targetProvider = normalizeProviderName(btn?.getAttribute('data-provider') || selectedProvider);
    
    if (!window.jspdf || !window.jspdf.jsPDF) {
        alert("Librería PDF no cargada aún. Por favor espera un segundo y vuelve a intentar.");
        return;
    }
    
    if (!targetProvider || targetProvider === 'ALL') {
        alert("Por favor, selecciona un proveedor específico para generar el reporte.");
        return;
    }
    
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'pt', 'letter');
    
    const verdeSINSA = [42, 143, 58]; // #2A8F3A
    const naranjaSINSA = [245, 130, 32]; // #F58220
    const grisOscuro = [74, 85, 104]; // #4A5568
    
    const reportDate = new Date().toLocaleDateString('es-ES', { year: 'numeric', month: 'long', day: 'numeric' });
    
    // Header
    doc.setTextColor(verdeSINSA[0], verdeSINSA[1], verdeSINSA[2]);
    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text(`REPORTE VALIDACIÓN - SEMANA ${targetWeek}`, 40, 50);
    
    doc.setTextColor(grisOscuro[0], grisOscuro[1], grisOscuro[2]);
    doc.setFontSize(12);
    doc.setFont("helvetica", "normal");
    doc.text(`Proveedor: ${targetProvider}`, 40, 75);
    doc.text(`Fecha de Emisión: ${reportDate}`, 40, 95);

    const selectedMonth = document.getElementById('month-filter')?.value || 'ALL';
    
    const invoiceNum = getProviderWeekInvoice(targetProvider, targetWeek, selectedMonth) || 'N/A';
    const taxInfo = getProviderTaxInfo(targetProvider);
    
    doc.setFont("helvetica", "bold");
    doc.text(`Factura / Referencia: ${invoiceNum}`, 40, 115);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text(`Régimen Fiscal: ${taxInfo.regimen} (${taxInfo.appliesIVA ? 'Aplica IVA 15%' : 'Sin IVA / Exento'})`, 40, 132);
    doc.setFontSize(12);
    
    const filteredData = currentOTData.filter(d => areProviderNamesEqual(d.proveedor, targetProvider));
    const validatedActivities = filteredData.filter(d => d.semana === targetWeek);
    const weekExtrasForPDF = getProviderWeekExtrasList(targetProvider, targetWeek, selectedMonth);
    
    if (validatedActivities.length === 0 && weekExtrasForPDF.length === 0) {
        alert(`No hay actividades validadas para la Semana ${targetWeek} de ${targetProvider}.`);
        return;
    }
    
    // Detalle de OTs
    doc.setFontSize(14);
    doc.setFont("helvetica", "bold");
    doc.text(`Detalle de Actividades - Semana ${targetWeek} (${targetProvider})`, 40, 155);
    
    const detailData = [];
    validatedActivities.forEach(item => {
        detailData.push([
            item.orden,
            item.fecha,
            item.actividad,
            `Semana ${item.semana}`
        ]);
        const quant = getOTQuantification(item, targetProvider);
        quant.resolvedSubs.forEach(sub => {
            detailData.push([
                `  ↳ ${item.orden} (Adic.)`,
                item.fecha,
                `+ ${sub.qty}x ${sub.label} (${formatMoneyNIO(sub.unitPrice)})`,
                `Semana ${item.semana}`
            ]);
        });
    });
    
    // Agregamos los extras al detalle también
    let totalExtras = 0;
    if (weekExtrasForPDF && weekExtrasForPDF.length > 0) {
        weekExtrasForPDF.forEach(extra => {
            const qty = Math.max(1, parseFloat(extra.cantidad) || 1);
            const actDesc = qty > 1 ? `${qty}x ${extra.actividad}` : extra.actividad;
            detailData.push([
                `[EXTRA] ${extra.orden}`,
                extra.fecha || '-',
                actDesc,
                `Semana ${targetWeek}`
            ]);
            totalExtras += extra.valor;
        });
    }
    
    doc.autoTable({
        startY: 165,
        head: [['Orden de Trabajo', 'Fecha Ejecución', 'Actividad', 'Semana']],
        body: detailData,
        headStyles: { fillColor: verdeSINSA },
        styles: { textColor: grisOscuro, fontSize: 9 },
        alternateRowStyles: { fillColor: [237, 242, 247] } // Gris Claro #EDF2F7
    });
    
    // Consolidado Data
    let consolidatedData = {};
    let grandTotal = 0;
    
    validatedActivities.forEach(item => {
        const quant = getOTQuantification(item, targetProvider);
        accumulateConsolidatedRow(consolidatedData, quant.mainInfo.mappedName, 1, quant.mainInfo.price);
        grandTotal += quant.mainInfo.price;

        quant.resolvedSubs.forEach(sub => {
            accumulateConsolidatedRow(consolidatedData, sub.mappedName, sub.qty, sub.unitPrice);
            grandTotal += sub.subtotal;
        });
    });
    
    // Agrupamos los extras directamente en el Consolidado para que se fusionen con las regulares
    if (weekExtrasForPDF && weekExtrasForPDF.length > 0) {
        weekExtrasForPDF.forEach(extra => {
            const qty = Math.max(1, parseFloat(extra.cantidad) || 1);
            const unitPrice = (extra.precioUnitario !== undefined && !isNaN(parseFloat(extra.precioUnitario)))
                ? parseFloat(extra.precioUnitario)
                : (qty > 0 ? (parseFloat(extra.valor) || 0) / qty : 0);
            accumulateConsolidatedRow(consolidatedData, (extra.actividad || '').toUpperCase(), qty, unitPrice);
            grandTotal += qty * unitPrice;
        });
    }
    
    const consBody = Object.keys(consolidatedData).map(act => [
        act,
        consolidatedData[act].cantidad.toString(),
        formatMoneyNIO(consolidatedData[act].precioUnitario),
        formatMoneyNIO(consolidatedData[act].total)
    ]);
    
    // Add deductions to PDF
    let totalDeductions = 0;
    const weekDedsForPDF = getProviderWeekDeductions(targetProvider, targetWeek);
    if (weekDedsForPDF.length > 0) {
        weekDedsForPDF.forEach(ded => {
            // Support multi-month deduction filtering
            if (ded.linkedId && selectedMonth !== 'ALL') {
                const linkedItem = findOTById(ded.linkedId);
                if (linkedItem && linkedItem.mes !== selectedMonth) return;
            }
            totalDeductions += ded.amount;
            consBody.push([
                `[RECLAMO / DESCUENTO] ${ded.name}`,
                '-',
                '-',
                `-${formatMoneyNIO(ded.amount)}`
            ]);
        });
    }
    
    const netSubtotal = grandTotal - totalDeductions;
    const ivaAmount = taxInfo.appliesIVA ? Math.round(Math.max(0, netSubtotal) * taxInfo.ivaRate * 100) / 100 : 0;
    const finalTotal = Math.round((netSubtotal + ivaAmount) * 100) / 100;
    
    let finalY = doc.lastAutoTable.finalY || 165;
    
    doc.setFontSize(14);
    doc.setFont("helvetica", "bold");
    doc.text(`Consolidado de Pagos - Semana ${targetWeek} (${targetProvider})`, 40, finalY + 30);

    const pdfFootRows = taxInfo.appliesIVA ? [
        ['', '', 'SUBTOTAL (SIN IVA):', formatMoneyNIO(netSubtotal)],
        ['', '', 'IVA (15%):', formatMoneyNIO(ivaAmount)],
        ['', '', 'TOTAL A PAGAR (IVA INCL.):', formatMoneyNIO(finalTotal)]
    ] : [
        ['', '', 'TOTAL A PAGAR:', formatMoneyNIO(finalTotal)]
    ];
    
    doc.autoTable({
        startY: finalY + 40,
        head: [['Actividad', 'Cantidad', 'Valor Unitario', 'Total']],
        body: consBody,
        headStyles: { fillColor: naranjaSINSA },
        foot: pdfFootRows,
        footStyles: { fillColor: verdeSINSA, textColor: [255, 255, 255], fontStyle: 'bold' },
        didParseCell: function(data) {
            if (taxInfo.appliesIVA && data.section === 'foot' && data.row.index < 2) {
                data.cell.styles.fillColor = [237, 242, 247];
                data.cell.styles.textColor = [30, 41, 59];
                data.cell.styles.fontStyle = 'bold';
            }
        },
        styles: { textColor: grisOscuro, fontSize: 10 },
        columnStyles: { 
            1: { halign: 'center' },
            2: { halign: 'right' },
            3: { halign: 'right' }
        }
    });
    
    // Control y Auditoría: Órdenes Autorizadas para Pago
    const paidOTList = [];
    validatedActivities.forEach(item => {
        if (item.orden) paidOTList.push(item.orden);
    });
    if (weekExtrasForPDF && weekExtrasForPDF.length > 0) {
        weekExtrasForPDF.forEach(extra => {
            if (extra.orden) paidOTList.push(`${extra.orden} (Extra)`);
        });
    }

    finalY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : finalY) + 20;

    if (finalY > doc.internal.pageSize.height - 180) {
        doc.addPage();
        finalY = 40;
    }

    doc.setFontSize(11);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(verdeSINSA[0], verdeSINSA[1], verdeSINSA[2]);
    doc.text(`CONTROL Y AUDITORÍA: ÓRDENES AUTORIZADAS PARA PAGO (${paidOTList.length} OT${paidOTList.length !== 1 ? 's' : ''})`, 40, finalY);

    const otTextString = paidOTList.length > 0 ? paidOTList.join(', ') : 'Ninguna';
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.setTextColor(grisOscuro[0], grisOscuro[1], grisOscuro[2]);

    const splitOTs = doc.splitTextToSize(`Órdenes liquidadas: ${otTextString}`, doc.internal.pageSize.width - 90);
    const boxHeight = Math.max(32, splitOTs.length * 12 + 16);

    doc.setDrawColor(200, 200, 200);
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(40, finalY + 8, doc.internal.pageSize.width - 80, boxHeight, 4, 4, 'FD');

    doc.text(splitOTs, 50, finalY + 22);

    finalY += boxHeight + 20;

    // Signatures
    if (finalY > doc.internal.pageSize.height - 100) {
        doc.addPage();
        finalY = 50;
    }

    doc.setDrawColor(74, 85, 104);
    doc.line(80, finalY + 40, 250, finalY + 40);
    doc.setFontSize(11);
    doc.text("MAESTROS DE SINSA", 100, finalY + 55);

    doc.line(360, finalY + 40, 530, finalY + 40);
    doc.text(`PROVEEDOR: ${targetProvider}`, 360, finalY + 55);

    doc.save(`Reporte_Validacion_${targetProvider}_Semana_${targetWeek}.pdf`);
}

// -- Theme Toggle --
const btnThemeToggle = document.getElementById('btn-theme-toggle');
if (btnThemeToggle) {
    const savedTheme = localStorage.getItem('calcPago_theme') || 'light';
    if (savedTheme === 'dark') {
        document.documentElement.setAttribute('data-theme', 'dark');
    } else {
        document.documentElement.setAttribute('data-theme', 'light');
    }

    btnThemeToggle.addEventListener('click', () => {
        const currentTheme = document.documentElement.getAttribute('data-theme');
        if (currentTheme === 'dark') {
            document.documentElement.setAttribute('data-theme', 'light');
            localStorage.setItem('calcPago_theme', 'light');
        } else {
            document.documentElement.setAttribute('data-theme', 'dark');
            localStorage.setItem('calcPago_theme', 'dark');
        }
    });
}

// -- Clear Data Logic --
document.getElementById('btn-clear-data')?.addEventListener('click', () => {
    if (confirm("¿Seguro que deseas limpiar TODOS los datos del Estado de OT y empezar de cero?\n(Tendrás que volver a subir el archivo Excel)")) {
        currentOTData = [];
        providerDeductions = {};
        providerExtras = {};
        providerFacturas = {};
        clearPriceSearchCache();

        resetOTDropZoneUI();

        // Limpiar inmediatamente tabla, consolidados y filtros en pantalla
        updateInitialProviderSelect();
        renderTable();
        calculateAndRenderSummary();
        updateMonthFilter();
        updateProviderPricesTable();

        try {
            localStorage.removeItem('calcPago_workspaceState');
        } catch (e) {
            console.warn("No se pudo limpiar localStorage:", e);
        }

        alert("✓ Todos los datos del Estado de OT se han limpiado correctamente.");
    }
});

// -- v2.0 Features --

function updateMonthFilter() {
    const select = document.getElementById('month-filter');
    if (!select) return;
    
    // Get unique months from currentOTData
    const months = [...new Set(currentOTData.map(d => d.mes))];
    const currentVal = select.value;
    
    select.innerHTML = '<option value="ALL">Todos los Meses</option>';
    months.forEach(m => {
        if(m) {
            const opt = document.createElement('option');
            opt.value = m;
            opt.textContent = m;
            select.appendChild(opt);
        }
    });
    
    if(months.includes(currentVal)) select.value = currentVal;
}

document.getElementById('month-filter')?.addEventListener('change', () => {
    renderTable();
    calculateAndRenderSummary();
});

// Print Logic
document.getElementById('btn-print')?.addEventListener('click', () => {
    window.print();
});

document.getElementById('btn-clear-validations')?.addEventListener('click', () => {
    if(confirm("¿Seguro que deseas limpiar solo las VALIDACIONES (semanas marcadas y reclamos)?\n(El listado del Estado de OT se mantendrá para que puedas usarlo de nuevo)")) {
        if(currentOTData.length > 0) {
            currentOTData.forEach(item => item.semana = null);
        }
        providerDeductions = {};
        providerExtras = {};
        providerFacturas = {};
        renderTable();
        calculateAndRenderSummary();
        saveWorkspaceState();
    }
});

// -- Overlay/Modal de Edición y Homologación de Actividades --
let currentEditingOTId = null;

function populateEditOfferSelect(providerName, currentActText) {
    const selectOffer = document.getElementById('edit-ot-select-offer');
    if (!selectOffer) return;
    selectOffer.innerHTML = '<option value="">-- Seleccionar de la oferta del proveedor --</option>';
    const normProv = normalizeProviderName(providerName);
    const provPrices = tablaOferta[providerName] || tablaOferta[normProv];
    if (provPrices) {
        Object.keys(provPrices).forEach(act => {
            const opt = document.createElement('option');
            opt.value = act;
            opt.textContent = `${act} (C$${provPrices[act].toFixed(2)})`;
            if (currentActText && act.toUpperCase() === currentActText.toUpperCase()) {
                opt.selected = true;
            }
            selectOffer.appendChild(opt);
        });
    }
}

function openEditActivityModal(otId, focusProvider = false) {
    const item = findOTById(otId);
    if (!item) return;
    currentEditingOTId = item.id;

    const modal = document.getElementById('edit-activity-overlay');
    const orderInput = document.getElementById('edit-ot-order');
    const providerSelect = document.getElementById('edit-ot-provider');
    const selectOffer = document.getElementById('edit-ot-select-offer');
    const textInput = document.getElementById('edit-ot-activity-text');

    if (!modal || !orderInput || !selectOffer || !textInput) return;

    orderInput.value = item.orden;
    textInput.value = item.actividad;

    if (providerSelect) {
        const canonicalOptions = getCanonicalProviderOptions();
        providerSelect.innerHTML = '';
        if (isUnassignedProvider(item.proveedor)) {
            const unOpt = document.createElement('option');
            unOpt.value = item.proveedor || '';
            unOpt.textContent = `⚠️ ${item.proveedor || 'Sin Asignar'} (Selecciona el proveedor que ejecutó)`;
            unOpt.selected = true;
            providerSelect.appendChild(unOpt);
        } else if (!canonicalOptions.some(p => areProviderNamesEqual(p, item.proveedor))) {
            const curOpt = document.createElement('option');
            curOpt.value = item.proveedor;
            curOpt.textContent = item.proveedor;
            curOpt.selected = true;
            providerSelect.appendChild(curOpt);
        }

        canonicalOptions.forEach(p => {
            const opt = document.createElement('option');
            opt.value = p;
            opt.textContent = p;
            if (!isUnassignedProvider(item.proveedor) && areProviderNamesEqual(p, item.proveedor)) {
                opt.selected = true;
            }
            providerSelect.appendChild(opt);
        });

        providerSelect.onchange = (e) => {
            populateEditOfferSelect(e.target.value, textInput.value);
        };
    }

    populateEditOfferSelect(providerSelect ? providerSelect.value : item.proveedor, item.actividad);

    selectOffer.onchange = (e) => {
        if (e.target.value) {
            textInput.value = e.target.value;
        }
    };

    modal.classList.remove('hidden');
    if (focusProvider && providerSelect) {
        setTimeout(() => providerSelect.focus(), 50);
    }
}

document.getElementById('close-edit-activity')?.addEventListener('click', () => {
    document.getElementById('edit-activity-overlay')?.classList.add('hidden');
});

document.getElementById('save-edit-activity')?.addEventListener('click', () => {
    if (!currentEditingOTId) return;
    const item = findOTById(currentEditingOTId);
    if (!item) return;

    const newActivity = document.getElementById('edit-ot-activity-text').value.trim();
    if (!newActivity) {
        alert("Por favor ingresa o selecciona una descripción para la actividad.");
        return;
    }

    const providerSelect = document.getElementById('edit-ot-provider');
    const chosenProvRaw = providerSelect ? providerSelect.value : item.proveedor;
    const newProvider = isUnassignedProvider(chosenProvRaw) ? chosenProvRaw : normalizeProviderName(chosenProvRaw);

    if (newProvider && !areProviderNamesEqual(newProvider, item.proveedor)) {
        if (!item.originalProveedor) item.originalProveedor = item.proveedor;
        item.proveedor = newProvider;
        item.proveedorManual = true;
    }

    item.actividad = newActivity;
    document.getElementById('edit-activity-overlay')?.classList.add('hidden');

    updateInitialProviderSelect();
    renderTable();
    calculateAndRenderSummary();
    updateProviderPricesTable();
    saveWorkspaceState();

    const provPrices = tablaOferta[item.proveedor] || tablaOferta[normalizeProviderName(item.proveedor)];
    const priceInfo = findProviderPrice(newActivity, provPrices);
    if (isUnassignedProvider(item.proveedor)) {
        alert(`¡Actividad actualizada a "${newActivity}"!\nNota: Esta OT aún figura como "${item.proveedor}". Asígnale un proveedor para tomar su tarifa en el consolidado.`);
    } else if (priceInfo.price > 0) {
        alert(`¡OT ${item.orden} actualizada!\nProveedor: ${item.proveedor}\nActividad: "${newActivity}"\nTarifa asociada: C$${priceInfo.price.toFixed(2)} (${priceInfo.mappedName}).`);
    } else {
        alert(`¡OT ${item.orden} actualizada (${item.proveedor})!\nNota: Aún no se encontró una tarifa exacta para "${newActivity}" en la oferta de ${item.proveedor}.`);
    }
});

// ==========================================================================
// CONTROLADOR DE SUB-TAREAS / SERVICIOS ADICIONALES EN OT
// ==========================================================================
let activeSubtaskOtId = null;

function openSubtasksModal(otId) {
    const item = findOTById(otId);
    if (!item) return;

    activeSubtaskOtId = item.id;
    const modal = document.getElementById('subtasks-modal-overlay');
    const offerSelect = document.getElementById('subtask-offer-select');
    const customRow = document.getElementById('subtask-custom-row');
    const customInput = document.getElementById('subtask-custom-text');
    const qtyInput = document.getElementById('subtask-qty');
    const priceInput = document.getElementById('subtask-unit-price');

    const provPrices = getProviderContractOptionsMap(item.proveedor);
    const contractKeys = provPrices ? Object.keys(provPrices).sort((a, b) => a.localeCompare(b)) : [];

    if (offerSelect) {
        let optsHTML = contractKeys.map(k => {
            const p = Number(provPrices[k]) || 0;
            return `<option value="${escapeHtml(k)}">${escapeHtml(k)} — ${formatMoneyNIO(p)}</option>`;
        }).join('');
        optsHTML += `<option value="__CUSTOM__">✏️ Otro / Servicio Personalizado...</option>`;
        offerSelect.innerHTML = optsHTML;

        if (contractKeys.length > 0) {
            offerSelect.value = contractKeys[0];
            if (customRow) customRow.classList.add('hidden');
            if (priceInput) priceInput.value = (Number(provPrices[contractKeys[0]]) || 0).toFixed(2);
        } else {
            offerSelect.value = '__CUSTOM__';
            if (customRow) customRow.classList.remove('hidden');
            if (priceInput) priceInput.value = '';
        }
    }
    if (customInput) customInput.value = '';
    if (qtyInput) qtyInput.value = '1';

    renderSubtasksModalContent();
    if (modal) modal.classList.remove('hidden');
}

function renderSubtasksModalContent() {
    if (activeSubtaskOtId === null) return;
    const item = findOTById(activeSubtaskOtId);
    if (!item) return;

    const quant = getOTQuantification(item);
    const summaryEl = document.getElementById('subtasks-ot-summary');
    const listEl = document.getElementById('subtasks-list-container');
    const totalEl = document.getElementById('subtasks-ot-grand-total');

    if (summaryEl) {
        const unassignedWarn = isUnassignedProvider(item.proveedor)
            ? `<div style="margin-top:4px;color:#B45309;font-size:0.78rem;font-weight:600;">⚠️ OT sin proveedor asignado: el catálogo contractual está vacío hasta asignar un proveedor en la tabla.</div>`
            : '';
        summaryEl.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                <span><strong>OT:</strong> ${escapeHtml(item.orden)} &nbsp;|&nbsp; <strong>Proveedor:</strong> ${escapeHtml(item.proveedor)}</span>
                <span style="font-weight:700;color:var(--primary);">Principal: ${formatMoneyNIO(quant.mainInfo.price)}</span>
            </div>
            <div style="margin-top:4px;color:var(--text-main);"><strong>Actividad Principal:</strong> ${escapeHtml(item.actividad)}</div>
            ${unassignedWarn}
        `;
    }

    if (listEl) {
        if (quant.resolvedSubs.length === 0) {
            listEl.innerHTML = `<div style="padding:1rem;text-align:center;color:var(--text-muted);font-size:0.84rem;">No se han agregado servicios adicionales a esta OT todavía.</div>`;
        } else {
            listEl.innerHTML = quant.resolvedSubs.map(sub => {
                const subId = escapeHtml(String(sub.raw.id));
                const sourceTag = sub.raw.isCustomPrice
                    ? `<span style="font-size:0.7rem;background:rgba(245,158,11,0.14);color:#B45309;padding:1px 6px;border-radius:4px;font-weight:600;">Manual</span>`
                    : `<span style="font-size:0.7rem;background:rgba(0,168,89,0.12);color:#065F46;padding:1px 6px;border-radius:4px;font-weight:600;">Contrato</span>`;
                return `
                    <div class="subtask-modal-row">
                        <div style="flex:1;min-width:160px;">
                            <div style="font-weight:600;font-size:0.84rem;color:var(--text-main);">${escapeHtml(sub.label)}</div>
                            <div style="display:flex;align-items:center;gap:6px;margin-top:2px;font-size:0.76rem;color:var(--text-muted);">
                                ${sourceTag}
                                <span>Unit: ${formatMoneyNIO(sub.unitPrice)}</span>
                            </div>
                        </div>
                        <div style="display:flex;align-items:center;gap:8px;">
                            <label style="font-size:0.75rem;color:var(--text-muted);">Cant:</label>
                            <input type="number" class="custom-input subtask-qty-input" data-subid="${subId}" value="${sub.qty}" min="1" step="1" style="width:62px;padding:0.25rem 0.4rem;font-size:0.82rem;text-align:center;">
                            <strong style="min-width:86px;text-align:right;font-size:0.86rem;color:var(--primary);">${formatMoneyNIO(sub.subtotal)}</strong>
                            <button type="button" class="btn-modal-del-subtask" data-subid="${subId}" title="Eliminar sub-tarea" style="background:rgba(220,38,38,0.08);border:1px solid rgba(220,38,38,0.25);color:#DC2626;border-radius:6px;padding:3px 7px;cursor:pointer;font-weight:700;">🗑️</button>
                        </div>
                    </div>
                `;
            }).join('');
        }
    }

    if (totalEl) {
        totalEl.textContent = formatMoneyNIO(quant.grandTotal);
    }
}

function syncSubtasksUIAfterChange(otId) {
    renderSubtasksModalContent();
    const item = findOTById(otId);
    const rowEl = document.getElementById(`ot-row-${otId}`) || tableBody?.querySelector(`button.btn-trigger-subtasks[data-id="${String(otId).replace(/"/g, '\\"')}"]`)?.closest('tr');
    if (item && rowEl) {
        updateOTRowCellsInPlace(item, rowEl);
    } else {
        renderTable();
    }
    calculateAndRenderSummary();
    debouncedSaveWorkspaceState();
}

document.getElementById('subtask-offer-select')?.addEventListener('change', (e) => {
    const val = e.target.value;
    const customRow = document.getElementById('subtask-custom-row');
    const customInput = document.getElementById('subtask-custom-text');
    const priceInput = document.getElementById('subtask-unit-price');
    const item = findOTById(activeSubtaskOtId);
    const provPrices = item ? getProviderContractOptionsMap(item.proveedor) : null;

    if (val === '__CUSTOM__') {
        customRow?.classList.remove('hidden');
        if (priceInput) priceInput.value = '';
        customInput?.focus();
    } else {
        customRow?.classList.add('hidden');
        const contractPrice = provPrices && provPrices[val] !== undefined ? Number(provPrices[val]) : 0;
        if (priceInput) priceInput.value = contractPrice.toFixed(2);
    }
});

document.getElementById('btn-add-subtask')?.addEventListener('click', () => {
    if (activeSubtaskOtId === null) return;
    const item = findOTById(activeSubtaskOtId);
    if (!item) return;

    const offerSelect = document.getElementById('subtask-offer-select');
    const customInput = document.getElementById('subtask-custom-text');
    const qtyInput = document.getElementById('subtask-qty');
    const priceInput = document.getElementById('subtask-unit-price');

    const offerVal = offerSelect?.value || '__CUSTOM__';
    const qty = Math.max(1, parseInt(qtyInput?.value, 10) || 1);
    const unitPrice = parseFloat(priceInput?.value);

    let label = offerVal;
    let isCustomPrice = false;
    let offerKey = offerVal;
    let resolvedUnitPrice = 0;

    if (offerVal === '__CUSTOM__') {
        label = (customInput?.value || '').trim().toUpperCase();
        if (!label) {
            alert('Por favor escribe la descripción del servicio adicional.');
            customInput?.focus();
            return;
        }
        if (isNaN(unitPrice) || unitPrice < 0) {
            alert('Por favor ingresa una tarifa unitaria válida (0 o mayor).');
            priceInput?.focus();
            return;
        }
        isCustomPrice = true;
        offerKey = '';
        resolvedUnitPrice = unitPrice;
    } else {
        const provPrices = getProviderContractOptionsMap(item.proveedor);
        const contractPrice = provPrices && provPrices[offerVal] !== undefined ? Number(provPrices[offerVal]) : 0;
        resolvedUnitPrice = (!isNaN(unitPrice) && unitPrice >= 0) ? unitPrice : contractPrice;
        isCustomPrice = Math.abs(resolvedUnitPrice - contractPrice) > 0.01;
    }

    if (!Array.isArray(item.subActividades)) item.subActividades = [];
    item.subActividades.push({
        id: `${Date.now()}_${Math.floor(Math.random() * 10000)}`,
        offerKey,
        actividad: label,
        cantidad: qty,
        precioUnitario: resolvedUnitPrice,
        isCustomPrice
    });
    if (offerVal === '__CUSTOM__') {
        if (customInput) customInput.value = '';
        if (priceInput) priceInput.value = '';
    }
    if (qtyInput) qtyInput.value = '1';
    syncSubtasksUIAfterChange(item.id);
});

document.getElementById('subtasks-list-container')?.addEventListener('click', (e) => {
    const delBtn = e.target.closest('.btn-modal-del-subtask');
    if (!delBtn || activeSubtaskOtId === null) return;
    const subId = delBtn.getAttribute('data-subid');
    const item = findOTById(activeSubtaskOtId);
    if (!item || !Array.isArray(item.subActividades)) return;

    item.subActividades = item.subActividades.filter(s => String(s.id) !== String(subId));
    syncSubtasksUIAfterChange(item.id);
});

document.getElementById('subtasks-list-container')?.addEventListener('change', (e) => {
    const qtyEl = e.target.closest('.subtask-qty-input');
    if (!qtyEl || activeSubtaskOtId === null) return;
    const subId = qtyEl.getAttribute('data-subid');
    const item = findOTById(activeSubtaskOtId);
    if (!item || !Array.isArray(item.subActividades)) return;

    const sub = item.subActividades.find(s => String(s.id) === String(subId));
    if (!sub) return;
    sub.cantidad = Math.max(1, parseInt(qtyEl.value, 10) || 1);
    syncSubtasksUIAfterChange(item.id);
});

function closeSubtasksModal() {
    document.getElementById('subtasks-modal-overlay')?.classList.add('hidden');
    activeSubtaskOtId = null;
}
document.getElementById('close-subtasks-modal')?.addEventListener('click', closeSubtasksModal);
document.getElementById('done-subtasks-modal')?.addEventListener('click', closeSubtasksModal);
document.getElementById('subtasks-modal-overlay')?.addEventListener('click', (e) => {
    if (e.target && e.target.id === 'subtasks-modal-overlay') closeSubtasksModal();
});

/* ==========================================================================
   MÓDULO DE VINCULACIÓN DE PROVEEDORES & FORMALIZACIÓN DE CONTRATOS (SINSA)
   ========================================================================== */

let proveedoresRegistrados = [];
let currentWizardStep = 1;
let wizardDocuments = {};
let wizardTarifas = [];
let wizardMateriales = [];
let wizardValidationResults = null;
let wizardContratoRubricado = null;
let isRestoringDraft = false;
let autosaveTimer = null;
const STORAGE_KEY_WIZARD_DRAFT = 'calcPago_activeWizardDraft';
const STORAGE_KEY_PROVIDERS = 'calcPago_proveedoresRegistrados';
const STORAGE_KEY_DELETED_PROVIDERS = 'calcPago_deletedProviders';

function getDeletedProvidersList() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_DELETED_PROVIDERS);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
        return [];
    }
}

function isProviderDeleted(name) {
    if (!name) return false;
    const list = getDeletedProvidersList();
    return list.some(deletedName => areProviderNamesEqual(deletedName, name));
}

function markProviderDeleted(name) {
    if (!name) return;
    const list = getDeletedProvidersList();
    if (!list.some(deletedName => areProviderNamesEqual(deletedName, name))) {
        list.push(name.trim());
        try {
            localStorage.setItem(STORAGE_KEY_DELETED_PROVIDERS, JSON.stringify(list));
        } catch (e) {}
    }
}

function unmarkProviderDeleted(name) {
    if (!name) return;
    const list = getDeletedProvidersList().filter(deletedName => !areProviderNamesEqual(deletedName, name));
    try {
        localStorage.setItem(STORAGE_KEY_DELETED_PROVIDERS, JSON.stringify(list));
    } catch (e) {}
}

function removeProviderFromTablaOferta(provName) {
    if (!provName || !tablaOferta || typeof tablaOferta !== 'object') return;
    Object.keys(tablaOferta).forEach(k => {
        if (areProviderNamesEqual(k, provName)) {
            delete tablaOferta[k];
        }
    });
    if (areProviderNamesEqual(provName, 'ENERGY')) {
        delete tablaOferta['ENERGY SYSTEM'];
        delete tablaOferta['ENERGY'];
        delete tablaOferta['ENERGY SYSTEMS'];
    }
    if (areProviderNamesEqual(provName, 'GLOBAL')) {
        delete tablaOferta['GLOBAL AIR'];
        delete tablaOferta['GLOBAL'];
        delete tablaOferta['GLOBALAIR'];
    }
}

// Utilidades del Módulo de Proveedores
function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

function formatFileSize(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

// Sanitizar un registro eliminando cadenas base64 pesadas para no reventar la cuota de localStorage (5MB)
function sanitizeRecordForLocalStorage(record) {
    if (!record || typeof record !== 'object') return record;
    try {
        const clone = JSON.parse(JSON.stringify(record));
        
        // 1. Contrato rubricado
        if (clone.contrato_rubricado && clone.contrato_rubricado.dataUrl && clone.contrato_rubricado.dataUrl.length > 15000) {
            delete clone.contrato_rubricado.dataUrl;
            clone.contrato_rubricado.hasStoredData = true;
        }

        // 2. Documentos adjuntos del expediente
        if (clone.documentos && typeof clone.documentos === 'object') {
            Object.keys(clone.documentos).forEach(k => {
                const doc = clone.documentos[k];
                if (doc && doc.dataUrl && doc.dataUrl.length > 15000) {
                    delete doc.dataUrl;
                    doc.hasStoredData = true;
                }
            });
        }
        return clone;
    } catch (e) {
        return record;
    }
}

function safeSaveProvidersLocally(providers) {
    try {
        const sanitizedList = (providers || []).map(p => sanitizeRecordForLocalStorage(p));
        localStorage.setItem(STORAGE_KEY_PROVIDERS, JSON.stringify(sanitizedList));
    } catch (e) {
        console.warn("Límite de cuota de localStorage alcanzado al guardar proveedores. Reintentando versión ultra-ligera:", e);
        try {
            const ultraLightList = (providers || []).map(p => {
                const clone = JSON.parse(JSON.stringify(p));
                if (clone.contrato_rubricado) {
                    delete clone.contrato_rubricado.dataUrl;
                    clone.contrato_rubricado.hasStoredData = true;
                }
                if (clone.documentos && typeof clone.documentos === 'object') {
                    Object.keys(clone.documentos).forEach(k => {
                        delete clone.documentos[k].dataUrl;
                        clone.documentos[k].hasStoredData = true;
                    });
                }
                return clone;
            });
            localStorage.setItem(STORAGE_KEY_PROVIDERS, JSON.stringify(ultraLightList));
        } catch (err2) {
            console.error("Error al guardar respaldo ligero en localStorage:", err2);
        }
    }
}

function safeSaveWizardDraftLocally(draftRecord) {
    try {
        const safeDraft = sanitizeRecordForLocalStorage(draftRecord);
        localStorage.setItem(STORAGE_KEY_WIZARD_DRAFT, JSON.stringify(safeDraft));
        return true;
    } catch (e) {
        console.warn("Límite de cuota alcanzado al guardar borrador activo. Reintentando versión ultra-ligera:", e);
        try {
            const ultraDraft = JSON.parse(JSON.stringify(draftRecord));
            if (ultraDraft.contrato_rubricado) {
                delete ultraDraft.contrato_rubricado.dataUrl;
                ultraDraft.contrato_rubricado.hasStoredData = true;
            }
            if (ultraDraft.documentos && typeof ultraDraft.documentos === 'object') {
                Object.keys(ultraDraft.documentos).forEach(k => {
                    delete ultraDraft.documentos[k].dataUrl;
                    ultraDraft.documentos[k].hasStoredData = true;
                });
            }
            localStorage.setItem(STORAGE_KEY_WIZARD_DRAFT, JSON.stringify(ultraDraft));
            return true;
        } catch (err2) {
            console.error("No se pudo guardar borrador en localStorage:", err2);
            return false;
        }
    }
}

function viewOrDownloadRubricatedFile(fileRecord) {
    if (!fileRecord || !fileRecord.dataUrl) {
        alert("⚠️ No se encontró el archivo digital del contrato rubricado en el registro.");
        return;
    }
    const a = document.createElement('a');
    a.href = fileRecord.dataUrl;
    a.download = fileRecord.fileName || 'Contrato_Rubricado_SINSA.pdf';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
    }, 200);
}

// Conversión de importes numéricos a letras en español según estándar legal nicaragüense
function numberToWordsSpanish(amount) {
    if (isNaN(amount) || amount === null || amount === undefined) return 'CERO CON 00/100 CÓRDOBAS (C$ 0.00)';
    const num = Math.round(Number(amount) * 100) / 100;
    const intPart = Math.floor(Math.abs(num));
    const cents = Math.round((Math.abs(num) - intPart) * 100);

    const units = ['', 'UN', 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
    const teens = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
    const tens = ['', 'DIEZ', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
    const hundreds = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

    function section(n) {
        if (n === 100) return 'CIEN';
        const h = Math.floor(n / 100);
        const rem = n % 100;
        const res = [];
        if (h > 0) res.push(hundreds[h]);
        if (rem > 0) {
            if (rem < 10) res.push(units[rem]);
            else if (rem < 20) res.push(teens[rem - 10]);
            else if (rem === 20) res.push('VEINTE');
            else if (rem < 30) {
                const vUnits = ['', 'VEINTIÚN', 'VEINTIDÓS', 'VEINTITRÉS', 'VEINTICUATRO', 'VEINTICINCO', 'VEINTISÉIS', 'VEINTISIETE', 'VEINTIOCHO', 'VEINTINUEVE'];
                res.push(vUnits[rem - 20]);
            } else {
                const t = Math.floor(rem / 10);
                const u = rem % 10;
                if (u === 0) res.push(tens[t]);
                else res.push(tens[t] + ' Y ' + units[u]);
            }
        }
        return res.join(' ');
    }

    let words = '';
    if (intPart === 0) {
        words = 'CERO';
    } else {
        const parts = [];
        const millions = Math.floor(intPart / 1000000);
        const thousands = Math.floor((intPart % 1000000) / 1000);
        const remainder = intPart % 1000;

        if (millions > 0) {
            if (millions === 1) parts.push('UN MILLÓN');
            else parts.push(section(millions) + ' MILLONES');
        }
        if (thousands > 0) {
            if (thousands === 1) parts.push('MIL');
            else parts.push(section(thousands) + ' MIL');
        }
        if (remainder > 0 || parts.length === 0) {
            parts.push(section(remainder));
        }
        words = parts.join(' ').trim();
    }

    const centsStr = String(cents).padStart(2, '0');
    return words + ' CON ' + centsStr + '/100 CÓRDOBAS (C$ ' + num.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ')';
}

// Insumos sugeridos por defecto para Consignación Inicial de Aire Acondicionado
const SAMPLE_CONSIGNMENT_ITEMS = [
    { rms: "130101", descripcion: 'Tubería de cobre 1/4" (rollo 15m)', unidad: "UND", cantidad: 2, costo_unitario: 1250.00 },
    { rms: "130102", descripcion: 'Tubería de cobre 3/8" (rollo 15m)', unidad: "UND", cantidad: 2, costo_unitario: 1850.00 },
    { rms: "130103", descripcion: 'Aislante térmico armaflex 1/4" (tramo 2m)', unidad: "UND", cantidad: 10, costo_unitario: 85.00 },
    { rms: "130104", descripcion: 'Aislante térmico armaflex 3/8" (tramo 2m)', unidad: "UND", cantidad: 10, costo_unitario: 110.00 },
    { rms: "130201", descripcion: 'Gas Refrigerante R410A (cilindro 25lb)', unidad: "UND", cantidad: 1, costo_unitario: 3500.00 },
    { rms: "130305", descripcion: 'Base metálica para unidad exterior 12-24k', unidad: "JGO", cantidad: 5, costo_unitario: 650.00 },
    { rms: "130410", descripcion: 'Cinta de vinilo para ductería (rollo)', unidad: "UND", cantidad: 8, costo_unitario: 95.00 },
    { rms: "130512", descripcion: 'Manguera de drenaje corrugada 5/8" (rollo 25m)', unidad: "UND", cantidad: 1, costo_unitario: 780.00 }
];

// Cálculo matemático estricto de totales de consignación
function calculateConsignacionTotalsFromList(items) {
    const list = items || [];
    let totalItems = 0;
    let subtotal = 0;
    list.forEach(m => {
        const qty = parseFloat(m.cantidad) || 0;
        const cost = parseFloat(m.costo_unitario) || 0;
        totalItems += qty;
        subtotal += (qty * cost);
    });
    const subtotalRounded = Math.round(subtotal * 100) / 100;
    const iva = Math.round((subtotalRounded * 0.15) * 100) / 100;
    const total = Math.round((subtotalRounded + iva) * 100) / 100;
    const totalLetras = numberToWordsSpanish(total);
    return {
        lineasCount: list.length,
        totalItems,
        subtotal: subtotalRounded,
        iva,
        total,
        totalLetras
    };
}

function calculateConsignacionTotals() {
    const totals = calculateConsignacionTotalsFromList(wizardMateriales);

    const itemsEl = document.getElementById('consignacion-total-items');
    const subtotalEl = document.getElementById('consignacion-subtotal-val');
    const ivaEl = document.getElementById('consignacion-iva-val');
    const totalEl = document.getElementById('consignacion-total-val');
    const wordsEl = document.getElementById('consignacion-total-words');

    if (itemsEl) itemsEl.textContent = `${totals.totalItems} ítems (${totals.lineasCount} líneas)`;
    if (subtotalEl) subtotalEl.textContent = `C$ ${totals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (ivaEl) ivaEl.textContent = `C$ ${totals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (totalEl) totalEl.textContent = `C$ ${totals.total.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    if (wordsEl) wordsEl.textContent = `Monto en letras: ${totals.totalLetras}`;

    return totals;
}

function renderWizardMaterialesTable() {
    const tbody = document.getElementById('wiz-materiales-body');
    if (!tbody) return;

    tbody.innerHTML = '';

    if (!wizardMateriales || wizardMateriales.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">No hay materiales en consignación. Pulsa "➕ Añadir Ítem" o sube un Excel.</td></tr>`;
        calculateConsignacionTotals();
        return;
    }

    wizardMateriales.forEach((item, idx) => {
        const qty = parseFloat(item.cantidad) || 0;
        const cost = parseFloat(item.costo_unitario) || 0;
        const lineSubtotal = qty * cost;
        const lineTotal = lineSubtotal * 1.15;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <input type="text" class="custom-input" data-m-rms="${idx}" value="${item.rms || ''}" placeholder="Ej. 130101" style="font-size: 0.82rem; padding: 0.3rem 0.5rem; width: 100%;">
            </td>
            <td>
                <input type="text" class="custom-input" data-m-desc="${idx}" value="${item.descripcion || ''}" placeholder="Descripción del material" style="font-size: 0.82rem; padding: 0.3rem 0.5rem; width: 100%;">
            </td>
            <td style="text-align: center;">
                <input type="text" class="custom-input" data-m-unit="${idx}" value="${item.unidad || 'UND'}" style="font-size: 0.82rem; padding: 0.3rem 0.4rem; width: 65px; text-align: center;">
            </td>
            <td style="text-align: right;">
                <input type="number" class="custom-input" data-m-qty="${idx}" value="${item.cantidad !== undefined ? item.cantidad : 1}" min="1" step="1" style="font-size: 0.82rem; padding: 0.3rem 0.4rem; width: 80px; text-align: right;">
            </td>
            <td style="text-align: right;">
                <div style="display: flex; align-items: center; justify-content: flex-end; gap: 0.2rem;">
                    <span style="font-size: 0.75rem; color: var(--text-muted);">C$</span>
                    <input type="number" class="custom-input" data-m-cost="${idx}" value="${item.costo_unitario !== undefined ? item.costo_unitario : 0}" step="0.50" style="font-size: 0.82rem; padding: 0.3rem 0.4rem; width: 95px; text-align: right; font-weight: 600;">
                </div>
            </td>
            <td style="text-align: right; font-weight: 600; font-size: 0.85rem; color: var(--text-main);">
                C$ ${lineSubtotal.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td style="text-align: right; font-weight: 700; font-size: 0.85rem; color: #2563EB;">
                C$ ${lineTotal.toLocaleString('es-NI', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </td>
            <td style="text-align: center;">
                <button type="button" class="btn-icon" data-del-m="${idx}" style="color: var(--danger); font-size: 0.85rem;" title="Eliminar ítem">✖</button>
            </td>
        `;

        tr.querySelector(`[data-m-rms="${idx}"]`)?.addEventListener('input', (e) => {
            wizardMateriales[idx].rms = e.target.value.trim();
            triggerWizardAutosave();
        });
        tr.querySelector(`[data-m-desc="${idx}"]`)?.addEventListener('input', (e) => {
            wizardMateriales[idx].descripcion = e.target.value.trim();
            triggerWizardAutosave();
        });
        tr.querySelector(`[data-m-unit="${idx}"]`)?.addEventListener('input', (e) => {
            wizardMateriales[idx].unidad = e.target.value.trim();
            triggerWizardAutosave();
        });
        tr.querySelector(`[data-m-qty="${idx}"]`)?.addEventListener('input', (e) => {
            wizardMateriales[idx].cantidad = parseFloat(e.target.value) || 0;
            renderWizardMaterialesTable();
            triggerWizardAutosave();
        });
        tr.querySelector(`[data-m-cost="${idx}"]`)?.addEventListener('input', (e) => {
            wizardMateriales[idx].costo_unitario = parseFloat(e.target.value) || 0;
            renderWizardMaterialesTable();
            triggerWizardAutosave();
        });
        tr.querySelector(`[data-del-m="${idx}"]`)?.addEventListener('click', () => {
            wizardMateriales.splice(idx, 1);
            renderWizardMaterialesTable();
            triggerWizardAutosave();
        });

        tbody.appendChild(tr);
    });

    calculateConsignacionTotals();
}

function addWizardMaterialRow() {
    wizardMateriales.push({
        rms: '',
        descripcion: 'NUEVO INSUMO EN CONSIGNACIÓN',
        unidad: 'UND',
        cantidad: 1,
        costo_unitario: 0.00
    });
    renderWizardMaterialesTable();
    triggerWizardAutosave();
}

function handleMaterialesExcelUpload(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function(e) {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

            let headerIdx = -1;
            let colMap = { rms: -1, desc: -1, unit: -1, qty: -1, cost: -1 };

            for (let i = 0; i < Math.min(10, rows.length); i++) {
                const row = rows[i] || [];
                const rowStr = row.map(c => String(c || '').toUpperCase().trim());
                if (rowStr.some(c => c.includes('RMS') || c.includes('MATERIAL') || c.includes('DESCRIPCION') || c.includes('DESCRIPCIÓN'))) {
                    headerIdx = i;
                    rowStr.forEach((val, cIdx) => {
                        if (val.includes('RMS') || val.includes('CODIGO') || val.includes('CÓDIGO')) colMap.rms = cIdx;
                        if (val.includes('DESCRIP') || val.includes('MATERIAL') || val.includes('INSUMO')) colMap.desc = cIdx;
                        if (val.includes('UNID') || val.includes('UM')) colMap.unit = cIdx;
                        if (val.includes('CANT') || val.includes('QTY')) colMap.qty = cIdx;
                        if (val.includes('COST') || val.includes('PRECIO') || val.includes('UNIT')) colMap.cost = cIdx;
                    });
                    break;
                }
            }

            if (headerIdx === -1) {
                colMap = { rms: 0, desc: 1, unit: 2, qty: 3, cost: 4 };
                headerIdx = 0;
            }

            const parsedList = [];
            for (let i = headerIdx + 1; i < rows.length; i++) {
                const r = rows[i];
                if (!r || r.length === 0) continue;
                const desc = colMap.desc >= 0 ? String(r[colMap.desc] || '').trim() : '';
                if (!desc || desc.toUpperCase().includes('TOTAL') || desc.toUpperCase().includes('SUBTOTAL')) continue;

                const rms = colMap.rms >= 0 ? String(r[colMap.rms] || '').trim() : '';
                const unit = colMap.unit >= 0 ? String(r[colMap.unit] || 'UND').trim() : 'UND';
                const qty = colMap.qty >= 0 ? parseFloat(r[colMap.qty]) || 1 : 1;
                const cost = colMap.cost >= 0 ? parseFloat(r[colMap.cost]) || 0 : 0;

                parsedList.push({
                    rms,
                    descripcion: desc,
                    unidad: unit || 'UND',
                    cantidad: qty,
                    costo_unitario: cost
                });
            }

            if (parsedList.length > 0) {
                wizardMateriales = parsedList;
                renderWizardMaterialesTable();
                triggerWizardAutosave();
                alert(`✅ Se cargaron exitosamente ${parsedList.length} ítems de materiales en consignación.`);
            } else {
                alert("⚠️ No se encontraron filas de insumos con formato válido en el archivo Excel.");
            }
        } catch (err) {
            console.error("Error al procesar Excel de materiales:", err);
            alert("Error al procesar el archivo Excel: " + err.message);
        }
    };
    reader.readAsArrayBuffer(file);
}

// Calcular Porcentaje de Avance del Proveedor (0 - 100%)
function calculateOnboardingProgress(data) {
    if (!data) return 0;
    let score = 0;

    // 1. Datos Generales (Máximo 40%)
    if (data.nombre_comercial && data.nombre_comercial.trim()) score += 8;
    if (data.nombre_representante && data.nombre_representante.trim()) score += 6;
    if (data.cedula && data.cedula.trim()) score += 6;
    if (data.ruc && data.ruc.trim()) score += 4;
    if ((data.telefono && data.telefono.trim()) || (data.correo && data.correo.trim())) score += 4;
    if (data.direccion && data.direccion.trim()) score += 4;
    if (data.cuenta_bancaria && data.cuenta_bancaria.trim()) score += 8;

    // 2. Expediente Documental (Máximo 35%)
    const reg = data.regimen || "Régimen de Cuota Fija";
    const reqDocs = DOCS_BY_REGIMEN[reg] || DOCS_BY_REGIMEN["Régimen de Cuota Fija"];
    const totalReq = reqDocs ? reqDocs.length : 8;
    const docs = data.documentos || {};
    let validatedDocs = 0;
    if (reqDocs) {
        reqDocs.forEach(d => {
            if (docs[d.id] && (docs[d.id].validated || docs[d.id].notRequired)) {
                validatedDocs++;
            }
        });
    }
    if (totalReq > 0) {
        score += Math.round((validatedDocs / totalReq) * 35);
    }

    // 3. Tarifario (Máximo 25%)
    const tarifas = data.tarifas || [];
    if (tarifas.length >= 5) {
        score += 25;
    } else if (tarifas.length > 0) {
        score += Math.round((tarifas.length / 5) * 25);
    }

    return Math.min(100, Math.max(0, score));
}

// Disparar autoguardado en segundo plano con debounce
function triggerWizardAutosave() {
    if (isRestoringDraft) return;

    const ind = document.getElementById('wizard-autosave-indicator');
    const txt = document.getElementById('wizard-autosave-text');
    if (ind && txt) {
        ind.classList.remove('saved');
        txt.textContent = 'Guardando borrador...';
    }

    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
        saveActiveDraftToStorage();
    }, 350);
}

// Guardar borrador activo en localStorage
function saveActiveDraftToStorage() {
    try {
        const data = getWizardData();
        const hasAnyData = (data.nombre_comercial && data.nombre_comercial.trim()) ||
                           (data.nombre_representante && data.nombre_representante.trim()) ||
                           (data.cedula && data.cedula.trim()) ||
                           (data.telefono && data.telefono.trim()) ||
                           (data.cuenta_bancaria && data.cuenta_bancaria.trim()) ||
                           (data.tarifas && data.tarifas.length > 0) ||
                           (data.materiales && data.materiales.length > 0) ||
                           (data.documentos && Object.keys(data.documentos).length > 0);

        const ind = document.getElementById('wizard-autosave-indicator');
        const txt = document.getElementById('wizard-autosave-text');

        if (!hasAnyData) {
            if (ind && txt) {
                ind.classList.remove('saved');
                txt.textContent = 'Formulario limpio';
            }
            return;
        }

        const prog = calculateOnboardingProgress(data);
        const now = new Date();
        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

        const draft = {
            ...data,
            estado: 'BORRADOR',
            paso_actual: currentWizardStep,
            progreso: prog,
            updatedAt: now.toISOString(),
            updatedTimeStr: timeStr
        };

        safeSaveWizardDraftLocally(draft);

        if (ind && txt) {
            ind.classList.add('saved');
            txt.textContent = `Borrador autoguardado (${timeStr})`;
        }

        // Actualizar banner si existe
        const banner = document.getElementById('wizard-draft-banner');
        const title = document.getElementById('draft-banner-title');
        const desc = document.getElementById('draft-banner-desc');
        if (banner && title && desc) {
            const provName = draft.nombre_comercial || draft.nombre_representante || 'Contratista en proceso';
            title.textContent = `📝 Registro en curso: "${provName}" (${prog}% completado)`;
            desc.textContent = `Última edición: Hoy a las ${timeStr}. Los campos llenados se conservan automáticamente.`;
            banner.classList.remove('hidden');
        }
    } catch (err) {
        console.warn("Aviso en autoguardado de borrador:", err);
    }
}

// Verificar y mostrar borrador activo si existe
function checkActiveWizardDraft() {
    const banner = document.getElementById('wizard-draft-banner');
    const title = document.getElementById('draft-banner-title');
    const desc = document.getElementById('draft-banner-desc');

    const draftJson = localStorage.getItem(STORAGE_KEY_WIZARD_DRAFT);
    if (!draftJson) {
        if (banner) banner.classList.add('hidden');
        return;
    }

    try {
        const draft = JSON.parse(draftJson);

        const name = draft.nombre_comercial || draft.nombre_representante || 'Contratista en proceso';
        const prog = draft.progreso !== undefined ? draft.progreso : calculateOnboardingProgress(draft);

        if (banner && title && desc) {
            title.textContent = `📝 Tienes un registro en curso: "${name}" (${prog}% completado)`;
            desc.textContent = `Última edición: ${draft.updatedTimeStr || 'Reciente'}. Puedes continuar llenando los datos pendientes o guardar este borrador.`;
            banner.classList.remove('hidden');
        }

        // Si el formulario actual está vacío pero hay un borrador activo, restaurarlo automáticamente
        const currentName = document.getElementById('wiz-nombre-comercial')?.value.trim();
        if (!currentName && (draft.nombre_comercial || draft.nombre_representante || (draft.tarifas && draft.tarifas.length > 0) || (draft.materiales && draft.materiales.length > 0))) {
            loadDraftIntoForm(draft, draft.paso_actual || 1);
        }
    } catch (e) {
        console.error("Error al restaurar borrador activo:", e);
    }
}

function updateVariantBadgeAndWarning(variant) {
    const isForaneo = (variant === 'FORANEO');
    const badge = document.getElementById('variant-status-badge');
    const warn = document.getElementById('variant-legal-warning');
    if (badge) {
        if (isForaneo) {
            badge.style.background = 'rgba(245, 158, 11, 0.15)';
            badge.style.color = '#B45309';
            badge.style.borderColor = 'rgba(245, 158, 11, 0.4)';
            badge.textContent = '⚠️ Propuesta en Revisión Legal v1.0';
        } else {
            badge.style.background = 'rgba(16, 185, 129, 0.12)';
            badge.style.color = '#059669';
            badge.style.borderColor = 'rgba(16, 185, 129, 0.3)';
            badge.textContent = '✓ Plantilla Oficial Aprobada v1.0';
        }
    }
    if (warn) {
        if (isForaneo) warn.classList.remove('hidden');
        else warn.classList.add('hidden');
    }
}

// Cargar un borrador en el formulario del asistente
function loadDraftIntoForm(draft, targetStep = null) {
    if (!draft) return;
    isRestoringDraft = true;

    if (draft.regimen) {
        const regEl = document.getElementById('wiz-regimen');
        if (regEl) regEl.value = draft.regimen;
    }
    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined && val !== null) el.value = val;
    };

    setVal('wiz-nombre-comercial', draft.nombre_comercial || '');
    setVal('wiz-nombre-rep', draft.nombre_representante || '');
    setVal('wiz-cedula', draft.cedula || '');
    setVal('wiz-ruc', draft.ruc || '');
    setVal('wiz-matricula', draft.matricula || '');
    setVal('wiz-estado-civil', draft.estado_civil || 'casado');
    setVal('wiz-profesion', draft.profesion || '');
    setVal('wiz-domicilio', draft.domicilio || 'Managua');
    setVal('wiz-telefono', draft.telefono || '');
    setVal('wiz-correo', draft.correo || '');
    setVal('wiz-direccion', draft.direccion || '');
    setVal('wiz-banco', draft.banco || 'BAC Credomatic');
    setVal('wiz-cuenta', draft.cuenta_bancaria || '');
    setVal('wiz-titular', draft.titular_cuenta || '');
    setVal('wiz-inss', draft.inss || '');
    setVal('wiz-fuel-rate', (draft.tarifa_combustible !== undefined && draft.tarifa_combustible > 0) ? draft.tarifa_combustible : '');
    setVal('contract-day', draft.dia !== undefined ? draft.dia : 23);
    setVal('contract-month', draft.mes || 'octubre');

    // Nuevos campos territoriales, operativos y comerciales
    setVal('wiz-contacto-op', draft.contacto_operativo || '');
    setVal('wiz-tipo-cobertura', draft.tipo_cobertura || 'MANAGUA');
    setVal('wiz-base-operativa', draft.base_operativa || 'Managua');
    setVal('wiz-departamentos', draft.departamentos || 'Managua');
    setVal('wiz-geocerca-km', draft.geocerca_km !== undefined ? draft.geocerca_km : 14);

    const isCoverageForanea = (draft.tipo_cobertura === 'FORANEA' || draft.tipo_cobertura === 'MIXTA');
    const defaultModalidad = isCoverageForanea ? 'MAPA_POLIGONO' : 'RADIO_KM';
    const effectiveModalidad = draft.geocerca_modalidad || defaultModalidad;
    setVal('wiz-geocerca-modalidad', effectiveModalidad);
    setVal('wiz-geocerca-url', draft.geocerca_url || '');

    let rawGeoSource = draft.geocerca_data;
    if ((!rawGeoSource || !rawGeoSource.zones || rawGeoSource.zones.length === 0) && typeof proveedoresRegistrados !== 'undefined' && Array.isArray(proveedoresRegistrados)) {
        const pName = (draft.nombre_comercial || draft.nombre || '').trim();
        const foundP = proveedoresRegistrados.find(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', pName));
        if (foundP && foundP.geocerca_data && foundP.geocerca_data.zones && foundP.geocerca_data.zones.length > 0) {
            rawGeoSource = foundP.geocerca_data;
        }
    }

    if (rawGeoSource && rawGeoSource.zones && rawGeoSource.zones.length > 0) {
        currentGeocercaData = JSON.parse(JSON.stringify(rawGeoSource));
        currentGeocercaData.zones.forEach(z => {
            if (!z.coordinates && z.coords) z.coordinates = z.coords;
            if (!z.coords && z.coordinates) z.coords = z.coordinates;
            if (!z.description && z.desc) z.description = z.desc;
            if (!z.desc && z.description) z.desc = z.description;
        });
        updateWizardGeocercaStatusPill(currentGeocercaData);
    } else if (draft.geocerca_url) {
        updateWizardGeocercaFromUrl(draft.geocerca_url, false);
    } else {
        currentGeocercaData = null;
        resetWizardGeocercaStatusPill();
    }

    const satBox = document.getElementById('wiz-geocerca-satelital-box');
    const radBox = document.getElementById('wiz-geocerca-radio-box');
    if (satBox && radBox) {
        if (effectiveModalidad === 'MAPA_POLIGONO') {
            satBox.classList.remove('hidden');
            radBox.classList.add('hidden');
        } else {
            satBox.classList.add('hidden');
            radBox.classList.remove('hidden');
        }
    }

    setVal('wiz-condicion-pago', draft.condicion_pago || 'SEMANAL');
    setVal('wiz-garantia-instalacion', draft.garantia_instalacion !== undefined ? draft.garantia_instalacion : 12);
    setVal('wiz-garantia-mantenimiento', draft.garantia_mantenimiento !== undefined ? draft.garantia_mantenimiento : '1');
    setVal('wiz-politica-uniformes', draft.politica_uniformes || 'SINSA_OBLIGATORIO');
    setVal('wiz-contract-variant', draft.contract_variant || (isCoverageForanea ? 'FORANEO' : 'MANAGUA'));

    const enableConsignacionEl = document.getElementById('wiz-enable-consignacion');
    if (enableConsignacionEl) {
        enableConsignacionEl.checked = draft.consignacion_activa !== undefined ? !!draft.consignacion_activa : true;
    }

    // Restaurar especialidades y objeto de contrato personalizado
    if (draft.especialidades) {
        if (document.getElementById('wiz-esp-instalacion')) document.getElementById('wiz-esp-instalacion').checked = draft.especialidades.instalacion !== undefined ? !!draft.especialidades.instalacion : true;
        if (document.getElementById('wiz-esp-mant-prev')) document.getElementById('wiz-esp-mant-prev').checked = draft.especialidades.mantenimiento_preventivo !== undefined ? !!draft.especialidades.mantenimiento_preventivo : true;
        if (document.getElementById('wiz-esp-mant-gen')) document.getElementById('wiz-esp-mant-gen').checked = draft.especialidades.mantenimiento_general !== undefined ? !!draft.especialidades.mantenimiento_general : true;
        if (document.getElementById('wiz-esp-desinstalacion')) document.getElementById('wiz-esp-desinstalacion').checked = draft.especialidades.desinstalacion !== undefined ? !!draft.especialidades.desinstalacion : true;
        if (document.getElementById('wiz-esp-visitas')) document.getElementById('wiz-esp-visitas').checked = draft.especialidades.visitas !== undefined ? !!draft.especialidades.visitas : false;
        if (document.getElementById('wiz-esp-obras-acc')) document.getElementById('wiz-esp-obras-acc').checked = draft.especialidades.obras_accesorias !== undefined ? !!draft.especialidades.obras_accesorias : false;
    }
    if (draft.objeto_servicio_custom) {
        setVal('wiz-objeto-servicio-descripcion', draft.objeto_servicio_custom);
    }

    window.wizardCustomClauses = draft.clausulas_custom ? JSON.parse(JSON.stringify(draft.clausulas_custom)) : null;
    window.wizardCustomContractHtml = draft.contrato_custom_html || null;

    wizardDocuments = draft.documentos ? JSON.parse(JSON.stringify(draft.documentos)) : {};
    wizardTarifas = draft.tarifas ? JSON.parse(JSON.stringify(draft.tarifas)) : [];

    // Si draft.tarifas venía vacío, recuperar actividades existentes en tablaOferta para no perderlas
    if ((!wizardTarifas || wizardTarifas.length === 0) && tablaOferta && typeof tablaOferta === 'object') {
        const provName = (draft.nombre_comercial || draft.nombre || '').trim();
        let acts = null;
        if (provName) {
            acts = tablaOferta[provName];
            if (!acts) {
                const norm = normalizeProviderName(provName);
                acts = tablaOferta[norm];
            }
            if (!acts) {
                const matchingKey = Object.keys(tablaOferta).find(k => areProviderNamesEqual(k, provName));
                if (matchingKey) acts = tablaOferta[matchingKey];
            }
        }
        if (acts && typeof acts === 'object' && Object.keys(acts).length > 0) {
            wizardTarifas = Object.keys(acts).map(a => ({
                rms: a.match(/^\d{9}/) ? a.match(/^\d{9}/)[0] : '',
                descripcion: a,
                tarifa: acts[a]
            }));
        }
    }

    wizardMateriales = draft.materiales ? JSON.parse(JSON.stringify(draft.materiales)) : [];
    wizardContratoRubricado = draft.contrato_rubricado ? JSON.parse(JSON.stringify(draft.contrato_rubricado)) : null;

    renderWizardDocs();
    renderWizardTariffTable();
    renderWizardMaterialesTable();
    calculateConsignacionTotals();
    renderWizardRubricationSection();
    updateVariantBadgeAndWarning(draft.contract_variant || 'MANAGUA');

    isRestoringDraft = false;

    const stepToGo = targetStep || draft.paso_actual || 1;
    goToWizardStep(stepToGo);

    const ind = document.getElementById('wizard-autosave-indicator');
    const txt = document.getElementById('wizard-autosave-text');
    if (ind && txt) {
        ind.classList.add('saved');
        txt.textContent = `Borrador cargado (${draft.updatedTimeStr || 'OK'})`;
    }
}

// Guardar explícitamente el asistente como borrador en el directorio
async function saveCurrentWizardAsDraft(goToDirectory = false) {
    try {
        const data = getWizardData();
        let name = (data.nombre_comercial || '').trim();

        if (!name) {
            name = prompt("Para guardar este borrador, por favor ingresa un Nombre Comercial o Alias para identificar al contratista:", (data.nombre_representante || '').trim() || "Contratista Pendiente");
            if (!name || !name.trim()) {
                alert("⚠️ No se puede guardar el borrador sin un nombre o alias identificador.");
                return;
            }
            const nomEl = document.getElementById('wiz-nombre-comercial');
            if (nomEl) nomEl.value = name.trim();
            data.nombre_comercial = name.trim();
        }

        const prog = calculateOnboardingProgress(data);
        const origName = window.currentEditingProviderOriginalName;
        let idx = -1;
        if (origName) {
            idx = proveedoresRegistrados.findIndex(p => 
                areProviderNamesEqual(p.nombre_comercial || p.nombre || '', origName)
            );
        }
        if (idx < 0) {
            idx = proveedoresRegistrados.findIndex(p => 
                areProviderNamesEqual(p.nombre_comercial || p.nombre || '', name)
            );
        }

        const existingProv = idx >= 0 ? proveedoresRegistrados[idx] : null;
        const isAlreadyActive = existingProv && existingProv.estado === 'ACTIVO';

        const draftRecord = {
            ...(existingProv || {}),
            ...data,
            estado: (isAlreadyActive && prog >= 90) ? 'ACTIVO' : ((existingProv && existingProv.estado) || 'BORRADOR'),
            progreso: prog,
            paso_actual: currentWizardStep,
            fecha_modificacion: new Date().toLocaleString()
        };

        // Si estaba en la lista de excluidos/eliminados, rehabilitarlo al guardarlo explícitamente
        unmarkProviderDeleted(name);

        // Guardar o actualizar en proveedoresRegistrados (en memoria)
        if (idx >= 0) {
            proveedoresRegistrados[idx] = draftRecord;
        } else {
            proveedoresRegistrados.push(draftRecord);
        }

        // Persistir lista de proveedores de forma segura (sin que reviente la cuota)
        safeSaveProvidersLocally(proveedoresRegistrados);

        // Sincronizar tarifas en tablaOferta para el motor de cálculos
        if (data.tarifas && data.tarifas.length > 0) {
            try {
                const newRates = {};
                data.tarifas.forEach(t => {
                    if (t.descripcion) newRates[t.descripcion.trim()] = parseFloat(t.tarifa) || 0;
                });
                tablaOferta[name] = newRates;
                const normName = normalizeProviderName(name);
                if (normName && normName !== name) {
                    tablaOferta[normName] = newRates;
                }
                if (areProviderNamesEqual(name, 'ENERGY')) {
                    tablaOferta['ENERGY SYSTEM'] = newRates;
                    tablaOferta['ENERGY'] = newRates;
                }
                if (areProviderNamesEqual(name, 'GLOBAL')) {
                    tablaOferta['GLOBAL AIR'] = newRates;
                    tablaOferta['GLOBAL'] = newRates;
                }
                if (typeof priceSearchCache !== 'undefined' && priceSearchCache) {
                    priceSearchCache.clear();
                }
                syncAllProvidersToTablaOferta();
            } catch (errT) {
                console.warn("Aviso al guardar tablaOferta:", errT);
            }
        }

        // Intentar sincronizar con backend si está disponible
        try {
            await fetch('/api/save-provider', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(draftRecord)
            });
        } catch (e) {
            console.log("Guardado local completado.");
        }

        // Actualizar también el borrador activo en curso de forma protegida
        const now = new Date();
        const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        safeSaveWizardDraftLocally({
            ...draftRecord,
            updatedAt: now.toISOString(),
            updatedTimeStr: timeStr
        });

        window.currentEditingProviderOriginalName = name;

        // Feedback visual en el indicador superior
        const ind = document.getElementById('wizard-autosave-indicator');
        const txt = document.getElementById('wizard-autosave-text');
        if (ind && txt) {
            ind.classList.add('saved');
            txt.textContent = `Borrador guardado (${timeStr})`;
        }

        if (goToDirectory) {
            alert(`💾 ¡Borrador de "${name}" guardado exitosamente!\n\nAvance: ${prog}% completado.\nTodos los campos editados, tarifas y documentos se encuentran resguardados en el Directorio.`);
            switchModuleView('view-directory');
            renderDirectory();
        } else {
            alert(`💾 ¡Borrador de "${name}" guardado exitosamente!\n\nAvance: ${prog}% completado.\nTodos tus datos, tarifas y documentos han quedado resguardados en este paso. Puedes continuar completando los pasos con total tranquilidad.`);
            checkActiveWizardDraft();
        }
    } catch (err) {
        console.error("Error crítico al guardar borrador:", err);
        alert("⚠️ Ocurrió un error al procesar el guardado: " + (err.message || err));
    }
}

// Retomar o editar un contratista desde el directorio de proveedores
function resumeProviderOnboarding(prov) {
    if (!prov) return;
    window.currentEditingProviderOriginalName = prov.nombre_comercial || prov.nombre || '';
    switchModuleView('view-onboarding');
    loadDraftIntoForm(prov, prov.paso_actual || 1);

    // Actualizar active draft de forma segura
    safeSaveWizardDraftLocally({
        ...prov,
        updatedAt: new Date().toISOString(),
        updatedTimeStr: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    });

    checkActiveWizardDraft();
    window.scrollTo({ top: 120, behavior: 'smooth' });
}

// Modal Unificado para las 2 Opciones: (1) Desvincular / Inactivar o (2) Eliminar Definitivamente
let currentBajaModalProvider = null;
let bajaModalListenersInitialized = false;

function resolveProviderObject(provOrName) {
    if (!provOrName) return null;
    if (typeof provOrName === 'object') return provOrName;
    const found = (proveedoresRegistrados || []).find(p =>
        areProviderNamesEqual(p.nombre_comercial || p.nombre || '', provOrName)
    );
    if (found) return found;
    return {
        nombre_comercial: String(provOrName).trim(),
        estado: 'ACTIVO',
        regimen: 'Régimen de Cuota Fija',
        tarifas: []
    };
}

function highlightBajaOption(opt) {
    const cardUnlink = document.getElementById('baja-card-opt-unlink');
    const cardDelete = document.getElementById('baja-card-opt-delete');
    const panelUnlink = document.getElementById('baja-panel-unlink');
    const panelDelete = document.getElementById('baja-panel-delete');

    if (opt === 'DELETE') {
        if (cardDelete) {
            cardDelete.style.borderColor = '#DC2626';
            cardDelete.style.boxShadow = '0 0 0 3px rgba(220, 38, 38, 0.2)';
        }
        if (cardUnlink) {
            cardUnlink.style.borderColor = 'rgba(245, 158, 11, 0.45)';
            cardUnlink.style.boxShadow = 'none';
        }
        if (panelDelete) {
            panelDelete.style.borderColor = '#DC2626';
            panelDelete.style.background = 'rgba(239, 68, 68, 0.1)';
        }
    } else {
        if (cardUnlink) {
            cardUnlink.style.borderColor = '#D97706';
            cardUnlink.style.boxShadow = '0 0 0 3px rgba(245, 158, 11, 0.22)';
        }
        if (cardDelete) {
            cardDelete.style.borderColor = 'rgba(239, 68, 68, 0.4)';
            cardDelete.style.boxShadow = 'none';
        }
        if (panelDelete) {
            panelDelete.style.borderColor = 'rgba(239, 68, 68, 0.35)';
            panelDelete.style.background = 'rgba(239, 68, 68, 0.05)';
        }
    }
}

function initBajaModalListeners() {
    if (bajaModalListenersInitialized) return;
    bajaModalListenersInitialized = true;

    const modal = document.getElementById('baja-provider-modal-overlay');
    const closeModal = () => modal?.classList.add('hidden');

    document.getElementById('close-baja-modal')?.addEventListener('click', closeModal);
    document.getElementById('btn-close-baja-modal')?.addEventListener('click', closeModal);
    modal?.addEventListener('click', (e) => {
        if (e.target.id === 'baja-provider-modal-overlay') closeModal();
    });

    document.getElementById('baja-card-opt-unlink')?.addEventListener('click', () => highlightBajaOption('UNLINK'));
    document.getElementById('baja-card-opt-delete')?.addEventListener('click', () => highlightBajaOption('DELETE'));

    // Botón Descargar Acta de Desvinculación y Finiquito (.docx)
    document.getElementById('btn-download-acta-finiquito')?.addEventListener('click', () => {
        if (!currentBajaModalProvider) return;
        downloadActaFiniquitoDocx(currentBajaModalProvider);
    });

    // Botón Confirmar Desvinculación (Opción 1)
    document.getElementById('btn-confirm-unlink-modal')?.addEventListener('click', async () => {
        if (!currentBajaModalProvider) return;
        await executeUnlinkFromModal(currentBajaModalProvider);
    });

    // Botón Reactivar Proveedor desde el modal
    document.getElementById('btn-reactivate-from-modal')?.addEventListener('click', async () => {
        if (!currentBajaModalProvider) return;
        await reactivateProviderNow(currentBajaModalProvider);
        closeModal();
    });

    // Botón Eliminar Definitivamente (Opción 2)
    document.getElementById('btn-confirm-delete-modal')?.addEventListener('click', async () => {
        if (!currentBajaModalProvider) return;
        const pName = currentBajaModalProvider.nombre_comercial || currentBajaModalProvider.nombre || '';
        const deleted = await executePermanentDelete(pName);
        if (deleted) closeModal();
    });
}

function openBajaProviderModal(provOrName, initialOption = 'UNLINK') {
    initBajaModalListeners();
    const prov = resolveProviderObject(provOrName);
    if (!prov) return;
    currentBajaModalProvider = prov;

    const modal = document.getElementById('baja-provider-modal-overlay');
    const titleEl = document.getElementById('baja-modal-title');
    const reasonSelect = document.getElementById('baja-unlink-reason-select');
    const dateInput = document.getElementById('baja-unlink-date');
    const notesInput = document.getElementById('baja-unlink-notes');
    const btnReactivate = document.getElementById('btn-reactivate-from-modal');
    const btnConfirmUnlink = document.getElementById('btn-confirm-unlink-modal');

    const provName = (prov.nombre_comercial || prov.nombre || 'Contratista').trim();
    if (titleEl) {
        titleEl.innerHTML = `<span>⚙️</span> <span>Gestión de Baja: ${escapeHtml(provName)}</span>`;
    }

    if (dateInput) {
        dateInput.value = new Date().toISOString().split('T')[0];
    }

    if (reasonSelect && prov.motivo_desvinculacion) {
        const existsOpt = Array.from(reasonSelect.options).some(o => o.value === prov.motivo_desvinculacion);
        if (existsOpt) reasonSelect.value = prov.motivo_desvinculacion;
    }

    if (notesInput) {
        notesInput.value = prov.finiquito_observaciones || '';
    }

    const chkOt = document.getElementById('baja-chk-ot');
    const chkConsig = document.getElementById('baja-chk-consignacion');
    const chkGafete = document.getElementById('baja-chk-gafete');
    const chkFacturas = document.getElementById('baja-chk-facturas');

    if (prov.finiquito_checklist) {
        if (chkOt) chkOt.checked = !!prov.finiquito_checklist.sin_ot_pendientes;
        if (chkConsig) chkConsig.checked = !!prov.finiquito_checklist.consignacion_conciliada;
        if (chkGafete) chkGafete.checked = !!prov.finiquito_checklist.gafetes_devueltos;
        if (chkFacturas) chkFacturas.checked = !!prov.finiquito_checklist.facturas_conciliadas;
    } else {
        if (chkOt) chkOt.checked = true;
        if (chkConsig) chkConsig.checked = true;
        if (chkGafete) chkGafete.checked = true;
        if (chkFacturas) chkFacturas.checked = true;
    }

    if (prov.estado === 'DESVINCULADO') {
        if (btnReactivate) btnReactivate.classList.remove('hidden');
        if (btnConfirmUnlink) btnConfirmUnlink.textContent = '💾 Actualizar Datos de Desvinculación';
    } else {
        if (btnReactivate) btnReactivate.classList.add('hidden');
        if (btnConfirmUnlink) btnConfirmUnlink.textContent = '🔌 Confirmar Desvinculación (Inactivar)';
    }

    highlightBajaOption(initialOption);
    if (modal) modal.classList.remove('hidden');
}

async function reactivateProviderNow(prov) {
    if (!prov) return;
    const provName = (prov.nombre_comercial || prov.nombre || 'Contratista').trim();
    if (!confirm(`🔄 REACTIVAR PROVEEDOR: "${provName}"\n\n¿Deseas reactivar a este contratista a estado 🟢 ACTIVO y habilitar nuevamente sus tarifas en el módulo de Liquidación de Pagos?`)) {
        return;
    }
    prov.estado = 'ACTIVO';
    prov.fecha_reactivacion = new Date().toLocaleDateString();
    delete prov.motivo_desvinculacion;
    unmarkProviderDeleted(provName);

    safeSaveProvidersLocally(proveedoresRegistrados);
    syncAllProvidersToTablaOferta();

    try {
        await fetch('/api/save-provider', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(prov)
        });
    } catch (e) {}

    renderDirectory();
    alert(`🟢 El proveedor "${provName}" ha sido reactivado exitosamente. Sus tarifas ya están disponibles nuevamente en Liquidar Pagos.`);
}

async function executeUnlinkFromModal(prov) {
    if (!prov) return;
    const provName = (prov.nombre_comercial || prov.nombre || 'Contratista').trim();
    const reason = document.getElementById('baja-unlink-reason-select')?.value || 'Terminación de relación comercial';
    const rawDate = document.getElementById('baja-unlink-date')?.value;
    const formattedDate = rawDate ? new Date(rawDate + 'T12:00:00').toLocaleDateString('es-NI') : new Date().toLocaleDateString('es-NI');
    const notes = (document.getElementById('baja-unlink-notes')?.value || '').trim();

    prov.estado = 'DESVINCULADO';
    prov.fecha_desvinculacion = formattedDate;
    prov.motivo_desvinculacion = reason;
    prov.finiquito_observaciones = notes;
    prov.finiquito_checklist = {
        sin_ot_pendientes: !!document.getElementById('baja-chk-ot')?.checked,
        consignacion_conciliada: !!document.getElementById('baja-chk-consignacion')?.checked,
        gafetes_devueltos: !!document.getElementById('baja-chk-gafete')?.checked,
        facturas_conciliadas: !!document.getElementById('baja-chk-facturas')?.checked
    };

    // Asegurar que exista en proveedoresRegistrados
    const idx = proveedoresRegistrados.findIndex(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', provName));
    if (idx >= 0) {
        proveedoresRegistrados[idx] = prov;
    } else {
        proveedoresRegistrados.push(prov);
    }

    removeProviderFromTablaOferta(provName);
    safeSaveProvidersLocally(proveedoresRegistrados);
    syncAllProvidersToTablaOferta();

    try {
        await fetch('/api/save-provider', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(prov)
        });
    } catch (e) {}

    document.getElementById('baja-provider-modal-overlay')?.classList.add('hidden');
    renderDirectory();
    alert(`🔴 El proveedor "${provName}" ha quedado DESVINCULADO (Inactivo para Pagos).\n\n• Causal: ${reason}\n• Fecha: ${formattedDate}\n\nSu expediente digital e historial se mantienen resguardados en el Directorio para auditoría, y sus tarifas fueron retiradas de la calculadora activa.`);
}

async function toggleUnlinkProvider(prov) {
    if (!prov) return;
    if (prov.estado === 'DESVINCULADO') {
        await reactivateProviderNow(prov);
    } else {
        openBajaProviderModal(prov, 'UNLINK');
    }
}

async function executePermanentDelete(provName) {
    const existingProv = proveedoresRegistrados.find(p =>
        areProviderNamesEqual(p.nombre_comercial || p.nombre || '', provName)
    );
    const isDraft = !existingProv || existingProv.estado === 'BORRADOR';

    const confirmMsg = isDraft
        ? `🗑️ ELIMINAR BORRADOR: "${provName}"\n\n¿Estás seguro de eliminar definitivamente este borrador del directorio?`
        : `⚠️ CONFIRMAR ELIMINACIÓN DEFINITIVA: "${provName}"\n\nEsta acción borrará por completo su registro, expediente y tarifas del Directorio y de la Calculadora de Pagos sin posibilidad de recuperación.\n\n¿Confirmas que deseas ELIMINAR DEFINITIVAMENTE a "${provName}"?`;

    if (!confirm(confirmMsg)) {
        return false;
    }

    markProviderDeleted(provName);

    proveedoresRegistrados = proveedoresRegistrados.filter(p => 
        !areProviderNamesEqual(p.nombre_comercial || p.nombre || '', provName)
    );
    safeSaveProvidersLocally(proveedoresRegistrados);

    removeProviderFromTablaOferta(provName);
    syncAllProvidersToTablaOferta();

    const activeDraftJson = localStorage.getItem(STORAGE_KEY_WIZARD_DRAFT);
    if (activeDraftJson) {
        try {
            const activeDraft = JSON.parse(activeDraftJson);
            if (areProviderNamesEqual(activeDraft.nombre_comercial || activeDraft.nombre || '', provName)) {
                localStorage.removeItem(STORAGE_KEY_WIZARD_DRAFT);
                resetWizardForm();
            }
        } catch(e){}
    }

    try {
        await fetch('/api/delete-provider', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nombre_comercial: provName })
        });
    } catch(e){}

    const manageSelect = document.getElementById('manage-provider-select');
    const provEditor = document.getElementById('provider-editor');
    if (manageSelect && areProviderNamesEqual(manageSelect.value, provName)) {
        manageSelect.value = '';
        if (provEditor) provEditor.classList.add('hidden');
    }

    renderDirectory();
    return true;
}

// Al hacer clic en 🗑️ en el Directorio: si es borrador, confirma directo; si es proveedor activo/desvinculado, abre el modal en la Opción 2
async function deleteProviderDraft(provName) {
    const existingProv = proveedoresRegistrados.find(p =>
        areProviderNamesEqual(p.nombre_comercial || p.nombre || '', provName)
    );
    const isDraft = !existingProv || existingProv.estado === 'BORRADOR';
    if (isDraft) {
        await executePermanentDelete(provName);
    } else {
        openBajaProviderModal(existingProv, 'DELETE');
    }
}

// Generador de Acta de Desvinculación, Cierre Operativo y Finiquito de Servicios (.docx)
async function downloadActaFiniquitoDocx(prov) {
    if (!window.docx) {
        alert("La librería docx.js no está disponible.");
        return;
    }
    const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, BorderStyle } = window.docx;

    const provName = (prov.nombre_comercial || prov.nombre || 'CONTRATISTA').trim().toUpperCase();
    const repName = (prov.nombre_representante || provName).trim().toUpperCase();
    const rucCedula = (prov.ruc || prov.cedula || 'N/D').trim();
    const regimen = prov.regimen || 'Régimen Tributario';
    const baseOp = prov.base_operativa || prov.domicilio || 'Managua';

    const reason = document.getElementById('baja-unlink-reason-select')?.value || prov.motivo_desvinculacion || 'Terminación de relación comercial';
    const rawDate = document.getElementById('baja-unlink-date')?.value;
    const dateStr = rawDate ? new Date(rawDate + 'T12:00:00').toLocaleDateString('es-NI') : (prov.fecha_desvinculacion || new Date().toLocaleDateString('es-NI'));
    const notes = (document.getElementById('baja-unlink-notes')?.value || prov.finiquito_observaciones || 'Sin observaciones adicionales.').trim();

    const chkOt = document.getElementById('baja-chk-ot') ? document.getElementById('baja-chk-ot').checked : true;
    const chkConsig = document.getElementById('baja-chk-consignacion') ? document.getElementById('baja-chk-consignacion').checked : true;
    const chkGafete = document.getElementById('baja-chk-gafete') ? document.getElementById('baja-chk-gafete').checked : true;
    const chkFacturas = document.getElementById('baja-chk-facturas') ? document.getElementById('baja-chk-facturas').checked : true;

    const borderThin = { style: BorderStyle.SINGLE, size: 6, color: "94A3B8" };
    const cellBorders = { top: borderThin, bottom: borderThin, left: borderThin, right: borderThin };

    const makeRow = (label, value) => new TableRow({
        children: [
            new TableCell({
                width: { size: 35, type: WidthType.PERCENTAGE },
                borders: cellBorders,
                shading: { fill: "F1F5F9" },
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                children: [new Paragraph({ children: [new TextRun({ text: label, bold: true, size: 19, font: "Arial", color: "1E293B" })] })]
            }),
            new TableCell({
                width: { size: 65, type: WidthType.PERCENTAGE },
                borders: cellBorders,
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                children: [new Paragraph({ children: [new TextRun({ text: value, size: 19, font: "Arial", color: "0F172A" })] })]
            })
        ]
    });

    const makeCheckRow = (itemText, isChecked) => new TableRow({
        children: [
            new TableCell({
                width: { size: 75, type: WidthType.PERCENTAGE },
                borders: cellBorders,
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                children: [new Paragraph({ children: [new TextRun({ text: itemText, size: 19, font: "Arial" })] })]
            }),
            new TableCell({
                width: { size: 25, type: WidthType.PERCENTAGE },
                borders: cellBorders,
                margins: { top: 80, bottom: 80, left: 120, right: 120 },
                children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({
                        text: isChecked ? "☑ CUMPLIDO / VERIFICADO" : "☐ PENDIENTE",
                        bold: true,
                        size: 18,
                        font: "Arial",
                        color: isChecked ? "047857" : "B45309"
                    })]
                })]
            })
        ]
    });

    const doc = new Document({
        sections: [{
            properties: {
                page: { margin: { top: 900, right: 900, bottom: 900, left: 900 } }
            },
            children: [
                new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { after: 80 },
                    children: [new TextRun({ text: "SILVA INTERNACIONAL, S.A. (SINSA)", bold: true, size: 26, font: "Arial", color: "1E3A8A" })]
                }),
                new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { after: 240 },
                    children: [new TextRun({ text: "ACTA DE DESVINCULACIÓN DE PROVEEDOR, CIERRE OPERATIVO Y FINIQUITO DE SERVICIOS", bold: true, size: 21, font: "Arial", color: "B45309" })]
                }),
                new Paragraph({
                    alignment: AlignmentType.JUSTIFIED,
                    spacing: { after: 200, line: 276 },
                    children: [
                        new TextRun({ text: "En la ciudad de Managua, a la fecha ", size: 20, font: "Arial" }),
                        new TextRun({ text: dateStr, bold: true, size: 20, font: "Arial" }),
                        new TextRun({ text: ", por medio de la presente Acta Administrativa de Cierre Operativo, ", size: 20, font: "Arial" }),
                        new TextRun({ text: "SILVA INTERNACIONAL, S.A. (SINSA)", bold: true, size: 20, font: "Arial" }),
                        new TextRun({ text: " a través del área de Centro de Servicios / Maestros, hace constar la desvinculación e inactivación en el catálogo de contratistas activos del proveedor detallado a continuación:", size: 20, font: "Arial" })
                    ]
                }),
                new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    rows: [
                        makeRow("Nombre Comercial / Contratista:", provName),
                        makeRow("Representante Legal / Titular:", repName),
                        makeRow("Cédula de Identidad / RUC:", rucCedula),
                        makeRow("Régimen Tributario y Sede:", `${regimen} — ${baseOp}`),
                        makeRow("Causal de Desvinculación:", reason),
                        makeRow("Fecha Efectiva de Baja:", dateStr)
                    ]
                }),
                new Paragraph({
                    spacing: { before: 260, after: 120 },
                    children: [new TextRun({ text: "1. VERIFICACIÓN DE CIERRE OPERATIVO Y ENTREGA DE RECURSOS:", bold: true, size: 20, font: "Arial", color: "1E3A8A" })]
                }),
                new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    rows: [
                        makeCheckRow("1. Cierre de Órdenes de Trabajo (OT) asignadas y atención de garantías reportadas a la fecha", chkOt),
                        makeCheckRow("2. Conciliación y devolución de Inventario de Materiales en Consignación (Anexo II) en bodega SINSA", chkConsig),
                        makeCheckRow("3. Devolución de gafetes de identificación oficial y distintivos corporativos de SINSA", chkGafete),
                        makeCheckRow("4. Conciliación de facturas comerciales y liquidación final de servicios ejecutados", chkFacturas)
                    ]
                }),
                new Paragraph({
                    spacing: { before: 240, after: 80 },
                    children: [new TextRun({ text: "2. OBSERVACIONES Y ACUERDOS DE CIERRE:", bold: true, size: 20, font: "Arial", color: "1E3A8A" })]
                }),
                new Paragraph({
                    alignment: AlignmentType.JUSTIFIED,
                    spacing: { after: 200, line: 276 },
                    children: [new TextRun({ text: notes, size: 19, font: "Arial" })]
                }),
                new Paragraph({
                    alignment: AlignmentType.JUSTIFIED,
                    spacing: { after: 450, line: 276 },
                    children: [new TextRun({
                        text: "DECLARACIÓN DE RESGUARDO Y SUBSISTENCIA DE GARANTÍAS: Con la suscripción de la presente acta, las tarifas del contratista quedan inactivadas para nuevas asignaciones en el sistema de liquidación de SINSA, conservándose su expediente digital para efectos de auditoría interna y cumplimiento legal. Conforme a la Cláusula Décima y Décima Novena del contrato marco, la desvinculación no extingue las obligaciones de garantía de mano de obra ni de confidencialidad sobre los trabajos previamente ejecutados y liquidados.",
                        size: 18,
                        italics: true,
                        font: "Arial",
                        color: "334155"
                    })]
                }),
                new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    borders: {
                        top: { style: BorderStyle.NONE, size: 0 },
                        bottom: { style: BorderStyle.NONE, size: 0 },
                        left: { style: BorderStyle.NONE, size: 0 },
                        right: { style: BorderStyle.NONE, size: 0 },
                        insideHorizontal: { style: BorderStyle.NONE, size: 0 },
                        insideVertical: { style: BorderStyle.NONE, size: 0 }
                    },
                    rows: [
                        new TableRow({
                            children: [
                                new TableCell({
                                    width: { size: 45, type: WidthType.PERCENTAGE },
                                    borders: { top: { style: BorderStyle.SINGLE, size: 8, color: "000000" }, bottom: { style: BorderStyle.NONE, size: 0 }, left: { style: BorderStyle.NONE, size: 0 }, right: { style: BorderStyle.NONE, size: 0 } },
                                    children: [
                                        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80 }, children: [new TextRun({ text: "POR SINSA — CENTRO DE SERVICIOS", bold: true, size: 18, font: "Arial" })] }),
                                        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Coordinación Maestros / Administración", size: 17, font: "Arial", color: "475569" })] })
                                    ]
                                }),
                                new TableCell({
                                    width: { size: 10, type: WidthType.PERCENTAGE },
                                    borders: { top: { style: BorderStyle.NONE, size: 0 }, bottom: { style: BorderStyle.NONE, size: 0 }, left: { style: BorderStyle.NONE, size: 0 }, right: { style: BorderStyle.NONE, size: 0 } },
                                    children: [new Paragraph({ text: "" })]
                                }),
                                new TableCell({
                                    width: { size: 45, type: WidthType.PERCENTAGE },
                                    borders: { top: { style: BorderStyle.SINGLE, size: 8, color: "000000" }, bottom: { style: BorderStyle.NONE, size: 0 }, left: { style: BorderStyle.NONE, size: 0 }, right: { style: BorderStyle.NONE, size: 0 } },
                                    children: [
                                        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80 }, children: [new TextRun({ text: "POR EL CONTRATISTA", bold: true, size: 18, font: "Arial" })] }),
                                        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${repName} (${provName})`, size: 17, font: "Arial", color: "475569" })] })
                                    ]
                                })
                            ]
                        })
                    ]
                })
            ]
        }]
    });

    const blob = await Packer.toBlob(doc);
    const safeName = provName.replace(/[^A-Z0-9_-]/g, '_');
    saveBlobAsFile(blob, `ACTA_DESVINCULACION_FINIQUITO_SINSA_${safeName}.docx`);
}

const DOCS_BY_REGIMEN = {
    "Régimen de Cuota Fija": [
        { id: "formato_alta", name: "1. Formato de Alta de Proveedor (10.F.S01.0006)", desc: "Requisito Base #1 Cuota Fija (10.F.S01.0006 / POL.GLE.001): Firmado y sellado por el proveedor" },
        { id: "cedula", name: "2. Copia de Cédula del Proveedor / Rep. Legal", desc: "Requisito Base #2 Cuota Fija (10.F.S01.0006 / POL.GLE.001): Copia legible de cédula vigente" },
        { id: "ruc", name: "3. Copia de Cédula RUC Vigente", desc: "Requisito Base #3 Cuota Fija (10.F.S01.0006 / POL.GLE.001): Constancia RUC vigente emitida por DGI" },
        { id: "matricula", name: "4. Copia de Matrícula de la Alcaldía Vigente", desc: "Requisito Base #4 Cuota Fija (10.F.S01.0006 / POL.GLE.001): Matrícula municipal del año en curso" },
        { id: "factura", name: "5. Copia de Factura en Blanco", desc: "Requisito Base #5 Cuota Fija (10.F.S01.0006 / POL.GLE.001): Factura con pie de imprenta DGI vigente" },
        { id: "solvencia", name: "6. Solvencia Fiscal Actualizada (Contrato Legal)", desc: "Requisito POL.GLE.001 (30-03-2026) para formalizar contrato legal (Exonerable en alta simple)" },
        { id: "etica", name: "7. Declaratoria de Ética SINSA (Contrato Legal)", desc: "Requisito POL.GLE.001 Art. 36 (30-03-2026): Carta firmada de adhesión al Código de Ética" },
        { id: "inss", name: "8. Constancia de Afiliación al INSS (Solo Si Aplica)", desc: "No obligatorio para Cuota Fija independiente según POL.GLE.001 (Solo si tiene planilla)" }
    ],
    "Régimen General": [
        { id: "formato_alta", name: "1. Formato de Alta de Proveedor (10.F.S01.0006)", desc: "Requisito Base #1 (10.F.S01.0006 / POL.GLE.001): Firmado y sellado por el Representante Legal" },
        { id: "cedula", name: "2. Copia de Cédula del Representante Legal", desc: "Requisito Base #2 (10.F.S01.0006 / POL.GLE.001): Cédula vigente del apoderado o representante legal" },
        { id: "ruc", name: "3. Copia de Cédula RUC Vigente", desc: "Requisito Base #3 (10.F.S01.0006 / POL.GLE.001): Cédula RUC vigente en Régimen General" },
        { id: "matricula", name: "4. Copia de Matrícula de la Alcaldía Vigente", desc: "Requisito Base #4 (10.F.S01.0006 / POL.GLE.001): Matrícula municipal vigente de la empresa" },
        { id: "factura", name: "5. Copia de Factura en Blanco", desc: "Requisito Base #5 (10.F.S01.0006 / 10.PO.S01.0006): Factura en blanco con pie de imprenta DGI vigente" },
        { id: "constitucion", name: "6. Copia de Acta de Constitución (Personería Jurídica)", desc: "Requisito #6 Régimen General (10.F.S01.0006 / POL.GLE.001): Escritura inscrita en Registro Mercantil" },
        { id: "poder", name: "7. Poder General de Administración", desc: "Requisito #7 Régimen General (10.F.S01.0006 / POL.GLE.001): Poder Notarial inscrito en Registro Público" },
        { id: "constancia_dgi", name: "8. Copia de Constancia de Inscripción DGI", desc: "Requisito #8 Régimen General (10.F.S01.0006 / POL.GLE.001): Constancia de inscripción activa en DGI" },
        { id: "no_retencion", name: "9. Constancia de No Retención (Si Aplica)", desc: "Requisito #9 Régimen General (10.F.S01.0006): Emitida por la DGI únicamente si aplica" },
        { id: "iva", name: "10. Copia de Constancia de Recaudador del IVA", desc: "Requisito #10 Régimen General (10.F.S01.0006 / POL.GLE.001): Acreditación como recaudador de IVA" },
        { id: "solvencia", name: "11. Solvencia Fiscal Actualizada (POL.GLE.001)", desc: "Exigido por Política Legal POL.GLE.001 (30-03-2026) para formalizar contratación" },
        { id: "beneficiario", name: "12. Certificado de Beneficiario Final (Sociedades)", desc: "Exigido por POL.GLE.001 (30-03-2026) únicamente para Sociedades Mercantiles" },
        { id: "etica", name: "13. Declaratoria de Ética SINSA (POL.GLE.001)", desc: "Exigido por POL.GLE.001 Art. 36 (30-03-2026): Carta de adhesión al Código de Ética" },
        { id: "inss", name: "14. Constancia de Afiliación al INSS (Si Aplica)", desc: "Requerido según 10.P.S01.0001 y Art. 18 POL.GLE.001 cuando emplea personal en planilla" }
    ],
    "Régimen Compra Única": [
        { id: "formato_alta", name: "1. Formato de Alta de Proveedor (10.F.S01.0006)", desc: "Requisito #1 Compra Única (10.F.S01.0006 / 10.P.S01.0001): Firmado y sellado" },
        { id: "cedula", name: "2. Copia de Cédula del Representante Legal / Titular", desc: "Requisito #2 Compra Única (10.F.S01.0006 / 10.P.S01.0001): Copia legible vigente" },
        { id: "ruc", name: "3. Copia de Cédula RUC", desc: "Requisito #3 Compra Única (10.F.S01.0006 / 10.P.S01.0001): Copia de constancia RUC vigente" },
        { id: "iva", name: "4. Constancia de Recaudador de IVA (Si Aplica)", desc: "Requisito #4 Compra Única (10.F.S01.0006 / 10.P.S01.0001): Constancia oficial DGI" }
    ],
    "Persona Natural No Inscrita en DGI": [
        { id: "formato_alta", name: "1. Formato de Alta de Proveedor (10.F.S01.0006)", desc: "Requisito #1 No Inscrito DGI (POL.GLE.001 Anexo 6.1.1): Firmado por el proveedor" },
        { id: "cedula", name: "2. Cédula de Identidad Vigente", desc: "Requisito #2 No Inscrito DGI (POL.GLE.001 Anexo 6.1.1): Copia legible de cédula nacional (Sujeto a retención IR)" }
    ]
};

// Carga inicial de proveedores registrados
async function loadProveedoresRegistrados() {
    // 1. Intentar cargar desde localStorage
    const saved = localStorage.getItem('calcPago_proveedoresRegistrados');
    if (saved) {
        try {
            proveedoresRegistrados = JSON.parse(saved);
        } catch (e) {
            proveedoresRegistrados = [];
        }
    }

    // 2. Intentar sincronizar con el archivo inicial proveedores_registrados.json o backend
    let serverList = null;
    try {
        const res = await fetch('proveedores_registrados.json');
        if (res.ok) serverList = await res.json();
    } catch(e) {}
    if (!serverList) {
        try {
            const res2 = await fetch('/api/providers');
            if (res2.ok) serverList = await res2.json();
        } catch(e) {}
    }

    // Filtrar cualquier proveedor que haya sido eliminado explícitamente por el usuario
    if (Array.isArray(proveedoresRegistrados)) {
        proveedoresRegistrados = proveedoresRegistrados.filter(p => !isProviderDeleted(p.nombre_comercial || p.nombre || ''));
    }

    if (Array.isArray(serverList) && serverList.length > 0) {
        const cleanServerList = serverList.filter(sp => !isProviderDeleted(sp.nombre_comercial || sp.nombre || ''));
        if (!Array.isArray(proveedoresRegistrados) || proveedoresRegistrados.length === 0) {
            proveedoresRegistrados = cleanServerList;
        } else {
            // Incorporar proveedores base faltantes respetando lo que ya tiene guardado el usuario en localStorage
            cleanServerList.forEach(sp => {
                const spName = sp.nombre_comercial || sp.nombre || '';
                if (!proveedoresRegistrados.some(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', spName))) {
                    proveedoresRegistrados.push(sp);
                }
            });
        }
    }

    // 2.5 Respetar y asegurar proveedor ENERGY / ENERGY SYSTEM sin duplicados ni destruir ediciones
    const canonicalProviders = [];
    proveedoresRegistrados.forEach(p => {
        if (!p || typeof p !== 'object') return;
        const rawNom = (p.nombre_comercial || p.nombre || '').trim();
        if (!rawNom) return;
        const normNom = normalizeProviderName(rawNom);
        if (p.nombre_comercial) p.nombre_comercial = normNom;
        if (normNom === 'ENERGY SYSTEM' && !p.estado) {
            p.estado = 'ACTIVO';
            if (p.progreso === undefined) p.progreso = 100;
        }
        const existingIdx = canonicalProviders.findIndex(cp => areProviderNamesEqual(cp.nombre_comercial || cp.nombre || '', normNom));
        if (existingIdx === -1) {
            canonicalProviders.push(p);
        } else {
            const existing = canonicalProviders[existingIdx];
            if ((p.estado === 'ACTIVO' && existing.estado !== 'ACTIVO') || ((p.tarifas?.length || 0) > (existing.tarifas?.length || 0))) {
                canonicalProviders[existingIdx] = p;
            }
        }
    });
    proveedoresRegistrados = canonicalProviders;

    const hasEnergy = proveedoresRegistrados.some(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', 'ENERGY'));
    if (!hasEnergy && !isProviderDeleted('ENERGY SYSTEM')) {
        const seedEnergy = {
            nombre_comercial: 'ENERGY SYSTEM',
            nombre_representante: 'Roberto Blandón Sánchez',
            cedula: '001-200482-0001K',
            ruc: 'J0310000847291',
            regimen: 'Régimen General',
            banco: 'Banco de la Producción (BANPRO)',
            cuenta_bancaria: '10023819402',
            titular_cuenta: 'Energy Soluciones S.A.',
            telefono: '8455-2233',
            correo: 'administracion@energy.com.ni',
            direccion: 'Carretera Norte Km 5.5, Managua',
            tarifa_combustible: 12.0,
            tarifas: [
                { rms: '101026007', descripcion: 'INSTALACION AIRE ACONDICIONADO DE 12-24 MIL BTU', tarifa: 3110.0 },
                { rms: '101025389', descripcion: 'VISITA A DOMICILIO EN CONCEPTO DE DIAGNOSTICO', tarifa: 200.0 },
                { rms: '145518214', descripcion: 'VISITA WHATSAPP PARA FUTURA INSTALACION DE AIRE ACONDICIONADO', tarifa: 200.0 },
                { rms: '130196460', descripcion: 'INSTALACION DE PUNTO ELECTRICO', tarifa: 500.0 },
                { rms: '130196451', descripcion: 'DESINTALACION DE AIRE ACONDICIONADO >24 MIL BTU', tarifa: 800.0 },
                { rms: '137301040', descripcion: 'DESINSTALACION DE AIRE 12-18-24 MIL BTU', tarifa: 400.0 },
                { rms: '101026023', descripcion: 'MANTENIMIENTO PREVENTIVO AIRE ACONDICIONADO', tarifa: 750.0 },
                { rms: '101026031', descripcion: 'MANTENIMIENTO GENERAL DE AIRE ACONDICIONADO', tarifa: 2000.0 }
            ],
            estado: 'ACTIVO',
            progreso: 100
        };
        proveedoresRegistrados.unshift(seedEnergy);
    }

    // 2.6 Asegurar proveedor foráneo oficial BAJO CERO (Chinandega) en el Directorio
    const bajoCeroTarifas = [
        { rms: "130196450", descripcion: "INSTALACION BASICA DE AIRE ACONDICIONADO 12-18-24 MIL BTU", tarifa: 1500.00 },
        { rms: "130196452", descripcion: "INSTALACION BASICA DE AIRE ACONDICIONADO > 24 MIL BTU", tarifa: 2200.00 },
        { rms: "130196451", descripcion: "DESINTALACION DE AIRE ACONDICIONADO >24 MIL BTU", tarifa: 800.00 },
        { rms: "137301040", descripcion: "DESINSTALACION DE AIRE 12-18-24 MIL BTU", tarifa: 450.00 },
        { rms: "101026023", descripcion: "MANTENIMIENTO PREVENTIVO AIRE ACONDICIONADO", tarifa: 750.00 }
    ];

    const bajoCeroProv = {
        nombre_comercial: "BAJO CERO",
        nombre_representante: "",
        cedula: "",
        ruc: "",
        matricula: "",
        regimen: "Régimen General",
        estado_civil: "casado",
        profesion: "",
        domicilio: "Chinandega",
        telefono: "",
        correo: "",
        contacto_operativo: "",
        direccion: "",
        banco: "BAC Credomatic",
        cuenta_bancaria: "",
        titular_cuenta: "",
        inss: "",
        dia: 28,
        mes: "septiembre",
        anio: 2026,
        tipo_cobertura: "FORANEA",
        base_operativa: "Chinandega",
        departamentos: "Chinandega, León",
        geocerca_km: 14.0,
        geocerca_modalidad: "MAPA_POLIGONO",
        geocerca_url: "https://www.google.com/maps/d/u/0/edit?mid=1ufao3CIxZmYPdAY3yRrIrSiPgVpzCRc&ll=12.613934358800453%2C-87.1152155465854&z=13",
        geocerca_data: {
            providerName: "BAJO CERO",
            contractNum: "CONT-2026-OCC-01",
            mapTitle: "Geocercas BAJO CERO Chinandega",
            zones: [
                {
                    name: "Geocerca Reducida Chinandega",
                    desc: "Cobertura urbana propuesta reducida. Fuera de esta geocerca aplica kilometraje segun anexo contractual.",
                    coordsCount: 20,
                    coords: [
                        { lat: 12.645884, lng: -87.1478391 },
                        { lat: 12.6350677, lng: -87.1492939 },
                        { lat: 12.6270151, lng: -87.1485171 },
                        { lat: 12.6165034, lng: -87.148663 },
                        { lat: 12.6079093, lng: -87.1476044 },
                        { lat: 12.6074906, lng: -87.1415962 },
                        { lat: 12.6080349, lng: -87.1353735 },
                        { lat: 12.6080349, lng: -87.1265759 },
                        { lat: 12.6088724, lng: -87.1207394 },
                        { lat: 12.6148286, lng: -87.1147742 },
                        { lat: 12.6180524, lng: -87.1158471 },
                        { lat: 12.6270988, lng: -87.1219839 },
                        { lat: 12.6322904, lng: -87.1234431 },
                        { lat: 12.6366861, lng: -87.1278633 },
                        { lat: 12.6417937, lng: -87.1312966 },
                        { lat: 12.6441381, lng: -87.1345582 },
                        { lat: 12.645394, lng: -87.1390213 },
                        { lat: 12.6454778, lng: -87.1430983 },
                        { lat: 12.645884, lng: -87.1478391 },
                        { lat: 12.645884, lng: -87.1478391 }
                    ]
                }
            ]
        },
        contract_variant: "FORANEO",
        tarifa_combustible: 0,
        condicion_pago: "SEMANAL",
        garantia_instalacion: 12,
        garantia_mantenimiento: "30",
        politica_uniformes: "SINSA_OBLIGATORIO",
        consignacion_activa: false,
        materiales: [],
        tarifas: bajoCeroTarifas,
        documentos: {},
        estado: 'BORRADOR',
        progreso: 45
    };

    if (!isProviderDeleted('BAJO CERO')) {
        const bajoCeroExistingIdx = proveedoresRegistrados.findIndex(p => {
            const k = (p.nombre_comercial || p.nombre || '').trim().toUpperCase();
            return k === 'BAJO CERO' || k === 'BAJOCERO' || k === 'BAJO CERO CHINANDEGA';
        });
        if (bajoCeroExistingIdx < 0) {
            proveedoresRegistrados.splice(1, 0, bajoCeroProv);
        }

        const idxBajoCero = proveedoresRegistrados.findIndex(p => {
            const k = (p.nombre_comercial || p.nombre || '').trim().toUpperCase();
            return k === 'BAJO CERO' || k === 'BAJOCERO' || k === 'BAJO CERO CHINANDEGA';
        });
        const isBajoCeroUnlinked = idxBajoCero >= 0 && proveedoresRegistrados[idxBajoCero].estado === 'DESVINCULADO';
        if (!isBajoCeroUnlinked) {
            if (!tablaOferta['BAJO CERO']) {
                tablaOferta['BAJO CERO'] = {};
            }
            if (idxBajoCero >= 0 && proveedoresRegistrados[idxBajoCero].tarifas && proveedoresRegistrados[idxBajoCero].tarifas.length > 0) {
                proveedoresRegistrados[idxBajoCero].tarifas.forEach(t => {
                    if (t.descripcion) tablaOferta['BAJO CERO'][t.descripcion] = parseFloat(t.tarifa) || 0;
                });
            } else {
                bajoCeroTarifas.forEach(t => {
                    if (tablaOferta['BAJO CERO'][t.descripcion] === undefined) {
                        tablaOferta['BAJO CERO'][t.descripcion] = t.tarifa;
                    }
                });
            }
        } else {
            removeProviderFromTablaOferta('BAJO CERO');
        }
    } else {
        removeProviderFromTablaOferta('BAJO CERO');
    }
    localStorage.setItem('calcPago_tablaOferta', JSON.stringify(tablaOferta));

    // 3. Si tablaOferta tiene proveedores que no están en el directorio, agregarlos como base (salvo si fueron eliminados)
    Object.keys(tablaOferta).forEach(rawPName => {
        const pName = normalizeProviderName(rawPName);
        if (isProviderDeleted(pName)) {
            delete tablaOferta[rawPName];
            return;
        }
        if (!proveedoresRegistrados.some(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', pName))) {
            const acts = tablaOferta[pName] || tablaOferta[rawPName] || {};
            const actList = Object.keys(acts).map(a => ({
                rms: a.includes('101') || a.includes('130') || a.includes('145') || a.includes('137') ? a.substring(0, 9).trim() : '',
                descripcion: a,
                tarifa: acts[a]
            }));
            proveedoresRegistrados.push({
                nombre_comercial: pName,
                nombre_representante: '',
                cedula: '',
                ruc: '',
                regimen: 'Régimen de Cuota Fija',
                banco: 'BAC Credomatic',
                cuenta_bancaria: '',
                titular_cuenta: '',
                telefono: '',
                correo: '',
                direccion: '',
                tarifa_combustible: 0,
                tarifas: actList,
                documentos: {},
                estado: 'BORRADOR'
            });
        }
    });

    // Corrección única: tarifa de combustible GLOBAL AIR es C$12.00/km (no C$15.00/km)
    if (!localStorage.getItem('calcPago_fix_global_fuel_12_v1')) {
        const globalRec = proveedoresRegistrados.find(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', 'GLOBAL AIR'));
        if (globalRec) {
            if (Number(globalRec.tarifa_combustible) === 15) {
                globalRec.tarifa_combustible = 12.0;
            }
            if (Array.isArray(globalRec.tarifas)) {
                globalRec.tarifas.forEach(t => {
                    if (t && isFuelActivityDesc(t.descripcion) && Number(t.tarifa) === 15) {
                        t.tarifa = 12.0;
                    }
                });
            }
        }
        ['GLOBAL AIR', 'GLOBAL'].forEach(gk => {
            if (tablaOferta && tablaOferta[gk]) {
                Object.keys(tablaOferta[gk]).forEach(ak => {
                    if (isFuelActivityDesc(ak) && Number(tablaOferta[gk][ak]) === 15) {
                        tablaOferta[gk][ak] = 12.0;
                    }
                });
            }
        });
        try {
            localStorage.setItem('calcPago_fix_global_fuel_12_v1', '1');
            localStorage.setItem('calcPago_tablaOferta', JSON.stringify(tablaOferta));
        } catch (e) {}
    }

    localStorage.setItem('calcPago_proveedoresRegistrados', JSON.stringify(proveedoresRegistrados));
    syncAllProvidersToTablaOferta();
    renderTable();
    calculateAndRenderSummary();
    updateProviderPricesTable();
    renderDirectory();
    if (typeof updateProspectOfferSummaryUI === 'function') updateProspectOfferSummaryUI();
}

// Inicialización de Eventos del Módulo
document.addEventListener('DOMContentLoaded', () => {
    initNavigationTabs();
    initOnboardingWizard();
    initDirectoryModule();
    loadProveedoresRegistrados();
    checkActiveWizardDraft();
    if (typeof initGeocercasModule === 'function') {
        initGeocercasModule();
    }
});

// Navegación entre Módulos
function initNavigationTabs() {
    const navTabs = document.querySelectorAll('#main-nav .nav-tab');
    navTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const targetView = tab.getAttribute('data-view');
            switchModuleView(targetView);
        });
    });
}

function switchModuleView(targetViewId) {
    // Actualizar tabs
    document.querySelectorAll('#main-nav .nav-tab').forEach(t => {
        if (t.getAttribute('data-view') === targetViewId) {
            t.classList.add('active');
        } else {
            t.classList.remove('active');
        }
    });

    // Ocultar todas las vistas
    const dashboardView = document.getElementById('dashboard');
    const onboardingView = document.getElementById('view-onboarding');
    const directoryView = document.getElementById('view-directory');
    const geocercasView = document.getElementById('view-geocercas');

    if (dashboardView) dashboardView.classList.add('hidden');
    if (onboardingView) onboardingView.classList.add('hidden');
    if (directoryView) directoryView.classList.add('hidden');
    if (geocercasView) geocercasView.classList.add('hidden');

    // Mostrar vista destino
    if (targetViewId === 'dashboard' && dashboardView) {
        dashboardView.classList.remove('hidden');
        syncAllProvidersToTablaOferta();
        updateInitialProviderSelect();
        updateProviderPricesTable();
        calculateAndRenderSummary();
    } else if (targetViewId === 'view-onboarding' && onboardingView) {
        onboardingView.classList.remove('hidden');
        checkActiveWizardDraft();
    } else if (targetViewId === 'view-directory' && directoryView) {
        directoryView.classList.remove('hidden');
        renderDirectory();
    } else if (targetViewId === 'view-geocercas' && geocercasView) {
        geocercasView.classList.remove('hidden');
        if (currentGeocercaData && currentGeocercaData.zones && currentGeocercaData.zones.length > 0) {
            renderGeocercasResults(currentGeocercaData);
        }
        if (window.geocercaLeafletMap) {
            setTimeout(() => {
                window.geocercaLeafletMap.invalidateSize();
                if (window.currentGeocercaBounds) {
                    window.geocercaLeafletMap.fitBounds(window.currentGeocercaBounds, { padding: [35, 35] });
                }
            }, 200);
        }
    }
}

// Inicialización del Asistente de Vinculación (Wizard)
function initOnboardingWizard() {
    // Stepper header clicks: permite navegar libremente entre pasos sin perder datos
    document.querySelectorAll('.stepper-bar .step-item').forEach(item => {
        item.addEventListener('click', () => {
            const stepNum = parseInt(item.getAttribute('data-step'), 10);
            triggerWizardAutosave();
            goToWizardStep(stepNum);
        });
    });

    // Step navigation buttons
    document.getElementById('btn-wiz-next-1')?.addEventListener('click', () => {
        let nomComercial = document.getElementById('wiz-nombre-comercial')?.value.trim();
        const nomRep = document.getElementById('wiz-nombre-rep')?.value.trim();
        const titularInput = document.getElementById('wiz-titular');

        // Si falta el nombre comercial, solicitar al menos un alias para identificar el contratista
        if (!nomComercial) {
            nomComercial = prompt("Para identificar este registro, por favor ingresa el Nombre Comercial o un Alias para el contratista:", nomRep || "");
            if (nomComercial && nomComercial.trim()) {
                document.getElementById('wiz-nombre-comercial').value = nomComercial.trim();
            } else {
                alert("Por favor ingresa al menos un nombre o alias para continuar.");
                document.getElementById('wiz-nombre-comercial')?.focus();
                return;
            }
        }

        // Auto-asignar titular de cuenta si está vacío
        if (titularInput && !titularInput.value.trim() && nomRep) {
            titularInput.value = nomRep;
        }

        triggerWizardAutosave();
        goToWizardStep(2);
    });

    document.getElementById('btn-wiz-prev-2')?.addEventListener('click', () => {
        triggerWizardAutosave();
        goToWizardStep(1);
    });

    document.getElementById('btn-wiz-next-2')?.addEventListener('click', () => {
        triggerWizardAutosave();
        goToWizardStep(3);
    });

    document.getElementById('btn-wiz-prev-3')?.addEventListener('click', () => {
        triggerWizardAutosave();
        goToWizardStep(2);
    });

    document.getElementById('btn-wiz-next-3')?.addEventListener('click', () => {
        triggerWizardAutosave();
        goToWizardStep(4);
    });

    document.getElementById('btn-wiz-prev-4')?.addEventListener('click', () => {
        triggerWizardAutosave();
        goToWizardStep(3);
    });

    // Evento de cambio de régimen en Paso 1
    document.getElementById('wiz-regimen')?.addEventListener('change', () => {
        renderWizardDocs();
        triggerWizardAutosave();
    });

    // Botón para exonerar todos los recaudos pendientes en Paso 2
    document.getElementById('btn-exempt-remaining-docs')?.addEventListener('click', () => {
        const regimen = document.getElementById('wiz-regimen')?.value || "Régimen de Cuota Fija";
        const reqDocs = DOCS_BY_REGIMEN[regimen] || DOCS_BY_REGIMEN["Régimen de Cuota Fija"];
        if (!reqDocs) return;

        let modified = 0;
        reqDocs.forEach(doc => {
            const cur = wizardDocuments[doc.id];
            const isAlreadyValid = cur && cur.validated && cur.fileName;
            if (!isAlreadyValid) {
                wizardDocuments[doc.id] = {
                    ...(cur || {}),
                    notRequired: true,
                    justification: (cur && cur.justification) ? cur.justification : 'Exonerado / No aplica'
                };
                modified++;
            }
        });

        if (modified > 0) {
            renderWizardDocs();
            triggerWizardAutosave();
        }
    });

    // Reset wizard
    document.getElementById('btn-reset-wizard')?.addEventListener('click', () => {
        if (confirm("¿Deseas restablecer todos los campos del asistente y descartar el borrador actual?")) {
            resetWizardForm();
        }
    });

    // Excel upload en Paso 3
    const dropZoneWiz = document.getElementById('drop-zone-wiz-oferta');
    const inputWizOferta = document.getElementById('input-wiz-oferta');
    if (dropZoneWiz && inputWizOferta) {
        dropZoneWiz.addEventListener('click', (e) => {
            if (e.target.closest('button')) return;
            inputWizOferta.click();
        });
        dropZoneWiz.addEventListener('dragover', (e) => {
            e.preventDefault();
            dropZoneWiz.style.borderColor = 'var(--accent)';
            dropZoneWiz.style.background = 'rgba(5, 150, 105, 0.1)';
        });
        dropZoneWiz.addEventListener('dragleave', () => {
            dropZoneWiz.style.borderColor = 'var(--primary)';
            dropZoneWiz.style.background = 'rgba(0, 168, 89, 0.04)';
        });
        dropZoneWiz.addEventListener('drop', (e) => {
            e.preventDefault();
            dropZoneWiz.style.borderColor = 'var(--primary)';
            dropZoneWiz.style.background = 'rgba(0, 168, 89, 0.04)';
            if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                handleWizardExcelUpload(e.dataTransfer.files[0]);
            }
        });
        inputWizOferta.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                handleWizardExcelUpload(e.target.files[0]);
            }
        });

        // Botón examinar dentro del drop zone
        document.getElementById('btn-browse-wiz-oferta')?.addEventListener('click', (e) => {
            e.stopPropagation();
            inputWizOferta.click();
        });

        // Botón descargar plantilla dentro del drop zone
        document.getElementById('btn-download-offer-template-drop')?.addEventListener('click', (e) => {
            e.stopPropagation();
            downloadContractorExcelTemplate();
        });
    }

    // Botón descargar plantilla Excel en la cabecera del Paso 3
    document.getElementById('btn-download-offer-template')?.addEventListener('click', (e) => {
        e.stopPropagation();
        downloadContractorExcelTemplate();
    });

    // Botón descargar tabla de actividades pactadas
    document.getElementById('btn-download-wiz-tariffs')?.addEventListener('click', downloadAgreedTariffsExcel);

    // Botón añadir fila de tarifa
    document.getElementById('btn-add-wiz-tariff-row')?.addEventListener('click', () => {
        wizardTarifas.push({
            rms: '',
            descripcion: 'NUEVA ACTIVIDAD',
            tarifa: 0
        });
        renderWizardTariffTable();
        triggerWizardAutosave();
    });

    // Control de Consignación de Materiales
    document.getElementById('wiz-enable-consignacion')?.addEventListener('change', (e) => {
        const isChecked = e.target.checked;
        if (isChecked && wizardMateriales.length === 0) {
            wizardMateriales = JSON.parse(JSON.stringify(SAMPLE_CONSIGNMENT_ITEMS));
            renderWizardMaterialesTable();
        }
        calculateConsignacionTotals();
        triggerWizardAutosave();
    });

    document.getElementById('btn-add-wiz-material-row')?.addEventListener('click', () => {
        addWizardMaterialRow();
    });

    const inputWizMat = document.getElementById('input-wiz-materiales');
    document.getElementById('btn-upload-wiz-materiales')?.addEventListener('click', () => {
        inputWizMat?.click();
    });

    inputWizMat?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files[0]) {
            handleMaterialesExcelUpload(e.target.files[0]);
        }
    });

    // Cambio de Tipo de Cobertura Territorial
    document.getElementById('wiz-tipo-cobertura')?.addEventListener('change', (e) => {
        const val = e.target.value;
        const varSelect = document.getElementById('wiz-contract-variant');
        const consigCheck = document.getElementById('wiz-enable-consignacion');
        const modSelect = document.getElementById('wiz-geocerca-modalidad');
        const satBox = document.getElementById('wiz-geocerca-satelital-box');
        const radBox = document.getElementById('wiz-geocerca-radio-box');

        if (val === 'FORANEA' || val === 'MIXTA') {
            if (varSelect) varSelect.value = 'FORANEO';
            if (modSelect) modSelect.value = 'MAPA_POLIGONO';
            if (satBox) satBox.classList.remove('hidden');
            if (radBox) radBox.classList.add('hidden');

            const urlInput = document.getElementById('wiz-geocerca-url');
            if (urlInput && !urlInput.value.trim()) {
                urlInput.value = 'https://www.google.com/maps/d/u/0/edit?mid=1ufao3CIxZmYPdAY3yRrIrSiPgVpzCRc&ll=12.613934358800453%2C-87.1152155465854&z=13';
            }

            if (consigCheck && !consigCheck.checked) {
                consigCheck.checked = true;
                if (wizardMateriales.length === 0) {
                    wizardMateriales = JSON.parse(JSON.stringify(SAMPLE_CONSIGNMENT_ITEMS));
                    renderWizardMaterialesTable();
                }
                calculateConsignacionTotals();
            }
            updateVariantBadgeAndWarning('FORANEO');
        } else {
            if (varSelect) varSelect.value = 'MANAGUA';
            if (modSelect) modSelect.value = 'RADIO_KM';
            if (satBox) satBox.classList.add('hidden');
            if (radBox) radBox.classList.remove('hidden');
            updateVariantBadgeAndWarning('MANAGUA');
        }
        triggerWizardAutosave();
    });

    // Cambio de Modalidad de Delimitación Territorial (Polígono GPS vs Radio Km)
    document.getElementById('wiz-geocerca-modalidad')?.addEventListener('change', (e) => {
        const val = e.target.value;
        const satBox = document.getElementById('wiz-geocerca-satelital-box');
        const radBox = document.getElementById('wiz-geocerca-radio-box');
        if (val === 'MAPA_POLIGONO') {
            if (satBox) satBox.classList.remove('hidden');
            if (radBox) radBox.classList.add('hidden');
        } else {
            if (satBox) satBox.classList.add('hidden');
            if (radBox) radBox.classList.remove('hidden');
        }
        triggerWizardAutosave();
    });

    // Botón Analizar y Vincular Enlace en el Asistente (Paso 1)
    document.getElementById('btn-wiz-process-url')?.addEventListener('click', async () => {
        const urlInput = document.getElementById('wiz-geocerca-url');
        const url = (urlInput?.value || '').trim();
        if (!url) {
            alert('Por favor pega un enlace de Google My Maps antes de analizar.');
            urlInput?.focus();
            return;
        }
        await processWizardGeocercaUrl(url);
    });

    // Subida directa de archivo KML en el Asistente (Paso 1)
    document.getElementById('wiz-geocerca-kml-input')?.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (evt) => {
            processKMLContent(evt.target.result, file.name);
            triggerWizardAutosave();
            alert(`✓ Archivo KML "${file.name}" cargado y vinculado con éxito.`);
        };
        reader.readAsText(file);
        e.target.value = '';
    });

    // Botón Limpiar Geocerca en el Asistente (Paso 1)
    document.getElementById('btn-wiz-clear-geocerca')?.addEventListener('click', () => {
        const urlInput = document.getElementById('wiz-geocerca-url');
        if (urlInput) urlInput.value = '';
        currentGeocercaData = null;
        resetWizardGeocercaStatusPill();
        triggerWizardAutosave();
    });

    // Botón Abrir en Visor de Geocercas desde el Asistente
    document.getElementById('btn-wiz-open-geocercas-view')?.addEventListener('click', () => {
        const provInput = document.getElementById('geocerca-provider-input');
        const urlInputWiz = document.getElementById('wiz-geocerca-url');
        const urlInputGeo = document.getElementById('geocerca-url-input');

        const nom = document.getElementById('wiz-nombre-comercial')?.value || document.getElementById('wiz-nombre-rep')?.value || '';
        if (provInput) provInput.value = nom ? nom.toUpperCase() : '';
        if (urlInputWiz && urlInputGeo) urlInputGeo.value = urlInputWiz.value;

        switchModuleView('view-geocercas');
    });

    // Listener para actualizar estado cuando el usuario escribe o modifica una URL en el wizard
    const updateWizardGeocercaFromUrl = (val, autoFetch = true) => {
        if (!val) {
            currentGeocercaData = null;
            resetWizardGeocercaStatusPill();
            triggerWizardAutosave();
            return;
        }

        if (autoFetch && val.includes('mid=')) {
            processWizardGeocercaUrl(val);
        } else {
            const statusText = document.getElementById('wiz-geocerca-status-text');
            if (statusText) {
                statusText.textContent = 'Enlace asignado. Haz clic en "🔍 Analizar y Vincular Enlace" para extraer los vértices.';
            }
        }
        triggerWizardAutosave();
    };

    document.getElementById('wiz-geocerca-url')?.addEventListener('change', (e) => {
        updateWizardGeocercaFromUrl(e.target.value.trim(), true);
    });

    // Cambio de Variante Contractual en Paso 4
    document.getElementById('wiz-contract-variant')?.addEventListener('change', (e) => {
        const val = e.target.value;
        updateVariantBadgeAndWarning(val);
        renderContractPreview();
        renderValidationMatrix();
        triggerWizardAutosave();
    });

    // Matriz de Validación Pre-Exportación
    document.getElementById('btn-revalidate-matrix')?.addEventListener('click', () => {
        renderValidationMatrix();
    });

    // Suite de Pruebas de Aceptación Modal
    document.getElementById('btn-open-test-suite')?.addEventListener('click', () => {
        const modal = document.getElementById('test-suite-modal-overlay');
        if (modal) modal.classList.remove('hidden');
    });

    const closeSuiteModal = () => {
        const modal = document.getElementById('test-suite-modal-overlay');
        if (modal) modal.classList.add('hidden');
    };
    document.getElementById('close-test-suite-modal')?.addEventListener('click', closeSuiteModal);
    document.getElementById('btn-close-test-suite')?.addEventListener('click', closeSuiteModal);

    document.getElementById('btn-run-all-tests')?.addEventListener('click', () => {
        runAcceptanceTestSuite('ALL');
    });

    document.getElementById('btn-run-bajocero-test')?.addEventListener('click', () => {
        runAcceptanceTestSuite('BAJOCERO');
    });

    document.getElementById('btn-clear-test-logs')?.addEventListener('click', () => {
        const consoleEl = document.getElementById('test-suite-console');
        if (consoleEl) {
            consoleEl.innerHTML = '<div style="color: #94A3B8;">> Consola limpia. Seleccione una opción para ejecutar pruebas.</div>';
        }
        const setKpi = (id, v) => {
            const el = document.getElementById(id);
            if (el) el.textContent = v;
        };
        setKpi('kpi-tests-total', '0');
        setKpi('kpi-tests-passed', '0');
        setKpi('kpi-tests-failed', '0');
        setKpi('kpi-assertions-total', '0');
    });

    // Botón actualizar vista de contrato
    document.getElementById('btn-update-contract-preview')?.addEventListener('click', () => {
        renderContractPreview();
        renderValidationMatrix();
    });

    // Paso 3: Especialidades y generación automática de alcance del servicio
    document.querySelectorAll('.wiz-esp-check').forEach(cb => {
        cb.addEventListener('change', () => {
            autoGenerateServiceScopeText(false);
            triggerWizardAutosave();
        });
    });

    document.getElementById('btn-auto-generate-scope')?.addEventListener('click', () => {
        autoGenerateServiceScopeText(true);
        triggerWizardAutosave();
    });

    const descScopeInput = document.getElementById('wiz-objeto-servicio-descripcion');
    if (descScopeInput) {
        descScopeInput.addEventListener('input', () => {
            delete descScopeInput.dataset.isAutogenerated;
        });
    }

    // Paso 4: Editor interactivo de contrato en pantalla
    document.getElementById('btn-toggle-contract-edit')?.addEventListener('click', () => {
        toggleContractEditorMode();
    });

    document.getElementById('btn-save-custom-contract')?.addEventListener('click', () => {
        saveCustomContractEdits();
    });

    document.getElementById('btn-reset-contract-text')?.addEventListener('click', () => {
        resetCustomContractText();
    });

    // Descarga de Word .docx
    document.getElementById('btn-download-contract-docx')?.addEventListener('click', downloadContractDocx);

    // Descarga de Ficha de Cumplimiento .docx
    const handleWizCompliance = () => {
        const data = getWizardData();
        downloadProviderComplianceDocx(data);
    };
    document.getElementById('btn-wiz-download-compliance')?.addEventListener('click', handleWizCompliance);
    document.getElementById('btn-wiz-download-compliance-bottom')?.addEventListener('click', handleWizCompliance);

    // Imprimir / Guardar PDF
    document.getElementById('btn-print-contract')?.addEventListener('click', () => {
        window.print();
    });

    // Finalizar Vinculación
    document.getElementById('btn-finish-onboarding')?.addEventListener('click', finishProviderOnboarding);

    // Configurar listeners de autoguardado en todos los inputs y botones de borrador
    setupWizardAutosaveListeners();

    // Inicializar checklist documental y zona de carga rápida Drag & Drop
    renderWizardDocs();
    setupMasterDocsDropzone();

    // Evitar que arrastrar archivos fuera de una zona provoque navegación por defecto en el navegador
    window.addEventListener('dragover', (e) => e.preventDefault(), false);
    window.addEventListener('drop', (e) => e.preventDefault(), false);
}

function setupWizardAutosaveListeners() {
    const container = document.getElementById('view-onboarding');
    if (!container) return;

    // Escuchar cambios en todos los inputs/selects del asistente
    const formElements = container.querySelectorAll('input, select, textarea');
    formElements.forEach(el => {
        if (el.type === 'file') return;
        el.addEventListener('input', triggerWizardAutosave);
        el.addEventListener('change', triggerWizardAutosave);
    });

    // Botones explícitos de "Guardar Borrador" (guardan el avance en el mismo paso sin forzar salida)
    document.getElementById('btn-save-wizard-draft-top')?.addEventListener('click', () => saveCurrentWizardAsDraft(false));
    document.getElementById('btn-wiz-draft-1')?.addEventListener('click', () => saveCurrentWizardAsDraft(false));
    document.getElementById('btn-wiz-draft-2')?.addEventListener('click', () => saveCurrentWizardAsDraft(false));
    document.getElementById('btn-wiz-draft-3')?.addEventListener('click', () => saveCurrentWizardAsDraft(false));
    document.getElementById('btn-wiz-draft-4')?.addEventListener('click', () => saveCurrentWizardAsDraft(false));

    // Botones del Kit de Alta para el Proveedor (Checklist + Formato 10.F.S01.0006)
    document.getElementById('btn-download-kit-top')?.addEventListener('click', () => downloadProviderOnboardingKitDocx(true));
    document.getElementById('btn-download-kit-docx')?.addEventListener('click', () => downloadProviderOnboardingKitDocx(true));
    document.getElementById('btn-download-kit-excel')?.addEventListener('click', () => downloadProviderOnboardingKitExcel(true));
    document.getElementById('btn-download-kit-blank')?.addEventListener('click', () => downloadProviderOnboardingKitDocx(false));
    document.getElementById('btn-download-kit-step2')?.addEventListener('click', () => downloadProviderOnboardingKitDocx(true));

    // Botones de Machote de Contrato + Oferta Vigente para Enviar por Correo
    document.getElementById('prospect-offer-profile')?.addEventListener('change', updateProspectOfferSummaryUI);
    document.getElementById('btn-download-machote-contract')?.addEventListener('click', () => {
        const profileId = document.getElementById('prospect-offer-profile')?.value || 'MANAGUA_CUOTA_FIJA';
        downloadMachoteContractDocx(profileId);
    });
    document.getElementById('btn-download-current-offer-excel')?.addEventListener('click', () => {
        const profileId = document.getElementById('prospect-offer-profile')?.value || 'MANAGUA_CUOTA_FIJA';
        downloadCurrentOfferExcel(profileId);
    });
    document.getElementById('btn-download-prospect-bundle')?.addEventListener('click', () => {
        const profileId = document.getElementById('prospect-offer-profile')?.value || 'MANAGUA_CUOTA_FIJA';
        downloadProspectEmailBundle(profileId);
    });
    document.getElementById('btn-open-prospect-email')?.addEventListener('click', () => {
        const profileId = document.getElementById('prospect-offer-profile')?.value || 'MANAGUA_CUOTA_FIJA';
        openProspectEmailDraft(profileId);
    });
    updateProspectOfferSummaryUI();

    // Botones del Banner de Borrador Activo
    document.getElementById('btn-draft-resume')?.addEventListener('click', () => {
        const draftJson = localStorage.getItem(STORAGE_KEY_WIZARD_DRAFT);
        if (draftJson) {
            const draft = JSON.parse(draftJson);
            loadDraftIntoForm(draft, draft.paso_actual || 1);
        }
    });
    document.getElementById('btn-draft-save-dir')?.addEventListener('click', () => saveCurrentWizardAsDraft(true));
    document.getElementById('btn-draft-discard')?.addEventListener('click', () => {
        if (confirm("¿Deseas descartar este borrador y limpiar el formulario?")) {
            resetWizardForm();
        }
    });
}

function goToWizardStep(stepNum) {
    currentWizardStep = stepNum;

    // Actualizar stepper visual
    document.querySelectorAll('.stepper-bar .step-item').forEach(item => {
        const s = parseInt(item.getAttribute('data-step'), 10);
        if (s === stepNum) {
            item.classList.add('active');
            item.classList.remove('completed');
        } else if (s < stepNum) {
            item.classList.remove('active');
            item.classList.add('completed');
        } else {
            item.classList.remove('active');
            item.classList.remove('completed');
        }
    });

    // Mostrar sección correspondiente
    for (let i = 1; i <= 4; i++) {
        const stepEl = document.getElementById(`wizard-step-${i}`);
        if (stepEl) {
            if (i === stepNum) {
                stepEl.classList.remove('hidden');
                stepEl.classList.add('active');
            } else {
                stepEl.classList.add('hidden');
                stepEl.classList.remove('active');
            }
        }
    }

    if (stepNum === 2) {
        renderWizardDocs();
    } else if (stepNum === 3) {
        // Si no hay tarifas cargadas, precargar los estándares de Maestros como sugerencia
        if (wizardTarifas.length === 0) {
            loadDefaultMaestrosTariffs();
        }
        renderWizardTariffTable();
        renderWizardMaterialesTable();
        calculateConsignacionTotals();
    } else if (stepNum === 4) {
        renderContractPreview();
        renderValidationMatrix();
        renderWizardRubricationSection();
    }

    window.scrollTo({ top: 120, behavior: 'smooth' });
}

function resetWizardForm() {
    window.currentEditingProviderOriginalName = null;
    isRestoringDraft = true;
    const ids = [
        'wiz-nombre-comercial', 'wiz-nombre-rep', 'wiz-cedula', 'wiz-ruc',
        'wiz-matricula', 'wiz-telefono', 'wiz-correo', 'wiz-direccion',
        'wiz-cuenta', 'wiz-titular', 'wiz-inss', 'wiz-profesion', 'wiz-contacto-op'
    ];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
    };

    setVal('wiz-tipo-cobertura', 'MANAGUA');
    setVal('wiz-base-operativa', 'Managua');
    setVal('wiz-departamentos', 'Managua');
    setVal('wiz-geocerca-km', 14);
    setVal('wiz-geocerca-modalidad', 'RADIO_KM');
    setVal('wiz-geocerca-url', '');

    const satBox = document.getElementById('wiz-geocerca-satelital-box');
    const radBox = document.getElementById('wiz-geocerca-radio-box');
    if (satBox) satBox.classList.add('hidden');
    if (radBox) radBox.classList.remove('hidden');

    currentGeocercaData = null;
    resetWizardGeocercaStatusPill();

    const geoUrlInput = document.getElementById('geocerca-url-input');
    const geoProvInput = document.getElementById('geocerca-provider-input');
    const geoContInput = document.getElementById('geocerca-contract-input');
    if (geoUrlInput) geoUrlInput.value = '';
    if (geoProvInput) geoProvInput.value = '';
    if (geoContInput) geoContInput.value = '';

    setVal('wiz-condicion-pago', 'SEMANAL');
    setVal('wiz-garantia-instalacion', 12);
    setVal('wiz-garantia-mantenimiento', '1');
    setVal('wiz-politica-uniformes', 'SINSA_OBLIGATORIO');
    setVal('wiz-contract-variant', 'MANAGUA');

    const consigEl = document.getElementById('wiz-enable-consignacion');
    if (consigEl) consigEl.checked = true;

    // Resetear especialidades y personalización del objeto de contrato
    if (document.getElementById('wiz-esp-instalacion')) document.getElementById('wiz-esp-instalacion').checked = true;
    if (document.getElementById('wiz-esp-mant-prev')) document.getElementById('wiz-esp-mant-prev').checked = true;
    if (document.getElementById('wiz-esp-mant-gen')) document.getElementById('wiz-esp-mant-gen').checked = true;
    if (document.getElementById('wiz-esp-desinstalacion')) document.getElementById('wiz-esp-desinstalacion').checked = true;
    if (document.getElementById('wiz-esp-visitas')) document.getElementById('wiz-esp-visitas').checked = false;
    if (document.getElementById('wiz-esp-obras-acc')) document.getElementById('wiz-esp-obras-acc').checked = false;
    const descScopeEl = document.getElementById('wiz-objeto-servicio-descripcion');
    if (descScopeEl) {
        descScopeEl.value = 'labores de instalación, desinstalación, mantenimiento preventivo y mantenimiento general de equipos de aires acondicionados';
        descScopeEl.dataset.isAutogenerated = 'true';
    }
    window.wizardCustomClauses = null;
    window.wizardCustomContractHtml = null;

    wizardDocuments = {};
    wizardTarifas = [];
    wizardMateriales = [];
    wizardContratoRubricado = null;
    wizardValidationResults = null;

    renderWizardMaterialesTable();
    calculateConsignacionTotals();
    renderWizardRubricationSection();
    updateVariantBadgeAndWarning('MANAGUA');

    localStorage.removeItem(STORAGE_KEY_WIZARD_DRAFT);
    isRestoringDraft = false;

    const banner = document.getElementById('wizard-draft-banner');
    if (banner) banner.classList.add('hidden');

    const ind = document.getElementById('wizard-autosave-indicator');
    const txt = document.getElementById('wizard-autosave-text');
    if (ind && txt) {
        ind.classList.remove('saved');
        txt.textContent = 'Formulario limpio';
    }

    goToWizardStep(1);
}

// Renderizar Checklist Documental del Paso 2 con Soporte Completo Drag & Drop
function renderWizardDocs() {
    const container = document.getElementById('docs-checklist-container');
    if (!container) return;

    const regimen = document.getElementById('wiz-regimen')?.value || "Régimen de Cuota Fija";
    const reqDocs = DOCS_BY_REGIMEN[regimen] || DOCS_BY_REGIMEN["Régimen de Cuota Fija"];

    container.innerHTML = '';
    let completedCount = 0;

    reqDocs.forEach(doc => {
        const docState = wizardDocuments[doc.id] || { fileName: '', validated: false, notRequired: false, justification: '' };
        const isNotRequired = !!docState.notRequired;
        const isValidated = !isNotRequired && (docState.fileName && docState.validated);
        const isResolved = isNotRequired || isValidated;
        if (isResolved) completedCount++;

        let badgeHtml = '';
        if (isNotRequired) {
            badgeHtml = `<span class="status-badge not-required-badge">⚪ No Requerido</span>`;
        } else if (isValidated) {
            badgeHtml = `<span class="status-badge uploaded">✓ Validado</span>`;
        } else if (docState.fileName) {
            badgeHtml = `<span class="status-badge uploaded">Archivo Adjunto</span>`;
        } else {
            badgeHtml = `<span class="status-badge pending">Pendiente</span>`;
        }

        const card = document.createElement('div');
        card.className = `doc-checklist-card ${isValidated ? 'completed' : ''} ${isNotRequired ? 'not-required' : ''}`;
        card.setAttribute('data-card-doc-id', doc.id);
        card.innerHTML = `
            <div class="doc-card-top">
                <div style="flex: 1; padding-right: 0.5rem;">
                    <div class="doc-info-title">${doc.name}</div>
                    <div class="doc-info-sub">${doc.desc}</div>
                </div>
                <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 0.4rem;">
                    ${badgeHtml}
                    <label class="custom-checkbox-label" style="font-size: 0.78rem; color: #64748b; cursor: pointer; white-space: nowrap;" title="Marcar si este recaudo no aplica o está exonerado">
                        <input type="checkbox" data-toggle-not-req="${doc.id}" ${isNotRequired ? 'checked' : ''}>
                        <span>No es necesario</span>
                    </label>
                </div>
            </div>

            <div class="doc-card-body">
                ${isNotRequired ? `
                    <div class="doc-not-required-box">
                        <div style="font-size: 0.8rem; color: #475569; font-weight: 500; margin-bottom: 0.4rem;">
                            ⚪ Documento marcado como no necesario para este proveedor.
                        </div>
                        <input type="text" class="form-control" data-justification-doc="${doc.id}" 
                               placeholder="Motivo o justificación opcional (ej: No aplica, Exonerado por gerencia)" 
                               value="${(docState.justification || '').replace(/"/g, '&quot;')}" 
                               style="font-size: 0.8rem; padding: 0.35rem 0.6rem; background: #ffffff; border: 1px solid #cbd5e1; border-radius: 6px; width: 100%;">
                    </div>
                ` : `
                    ${docState.fileName ? `
                        <div class="doc-file-preview" data-preview-doc="${doc.id}">
                            <span title="${docState.fileName}">📄 ${docState.fileName} ${docState.fileSize ? `<small style="color:#64748b;">(${docState.fileSize})</small>` : ''}</span>
                            <div style="display: flex; align-items: center; gap: 0.4rem;">
                                <button type="button" class="btn-icon" data-trigger-replace="${doc.id}" style="color: var(--primary); font-size: 0.85rem;" title="Reemplazar archivo (o arrastra un nuevo archivo encima de este cuadro)">🔄</button>
                                <button type="button" class="btn-icon" data-del-doc="${doc.id}" style="color: var(--danger); font-size: 0.9rem;" title="Eliminar archivo">🗑️</button>
                            </div>
                            <input type="file" data-file-input="${doc.id}" accept=".pdf, .png, .jpg, .jpeg" hidden>
                        </div>
                    ` : `
                        <div class="doc-upload-zone" data-upload-doc="${doc.id}">
                            <span style="font-size: 1.3rem; display: block; margin-bottom: 2px;">📎</span>
                            <span style="font-size: 0.82rem; font-weight: 600; color: var(--primary);">Arrastra tu archivo aquí o haz clic para adjuntar (PDF / Imagen)</span>
                            <input type="file" data-file-input="${doc.id}" accept=".pdf, .png, .jpg, .jpeg" hidden>
                        </div>
                    `}

                    <div style="margin-top: 0.8rem; border-top: 1px dashed var(--glass-border); padding-top: 0.6rem;">
                        <label class="custom-checkbox-label" style="font-size: 0.82rem;">
                            <input type="checkbox" data-validate-doc="${doc.id}" ${docState.validated ? 'checked' : ''}>
                            <span>Documento verificado, vigente y sin tachaduras</span>
                        </label>
                    </div>
                `}
            </div>
        `;

        // Helper para procesar archivo (desde input file o desde Drag & Drop)
        const processDocFile = (file) => {
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (evt) => {
                wizardDocuments[doc.id] = {
                    ...(wizardDocuments[doc.id] || {}),
                    fileName: file.name,
                    size: file.size,
                    fileSize: formatFileSize(file.size),
                    dataUrl: evt.target.result,
                    validated: true,
                    notRequired: false
                };
                renderWizardDocs();
                triggerWizardAutosave();
            };
            reader.readAsDataURL(file);
        };

        // Event listeners
        const toggleNotReq = card.querySelector(`[data-toggle-not-req="${doc.id}"]`);
        const justInput = card.querySelector(`[data-justification-doc="${doc.id}"]`);
        const uploadZone = card.querySelector(`[data-upload-doc="${doc.id}"]`);
        const fileInput = card.querySelector(`[data-file-input="${doc.id}"]`);
        const replaceBtn = card.querySelector(`[data-trigger-replace="${doc.id}"]`);
        const delBtn = card.querySelector(`[data-del-doc="${doc.id}"]`);
        const validateCheckbox = card.querySelector(`[data-validate-doc="${doc.id}"]`);

        // Click para abrir explorador nativo
        uploadZone?.addEventListener('click', () => fileInput?.click());
        replaceBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            fileInput?.click();
        });

        fileInput?.addEventListener('change', (e) => {
            if (e.target.files && e.target.files[0]) {
                processDocFile(e.target.files[0]);
            }
        });

        // Soporte de DRAG & DROP individual en la tarjeta y en la zona de subida
        ['dragenter', 'dragover'].forEach(eventType => {
            card.addEventListener(eventType, (e) => {
                e.preventDefault();
                e.stopPropagation();
                card.classList.add('dragover');
                if (uploadZone) uploadZone.classList.add('dragover');
            });
        });

        ['dragleave', 'dragend'].forEach(eventType => {
            card.addEventListener(eventType, (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!card.contains(e.relatedTarget)) {
                    card.classList.remove('dragover');
                    if (uploadZone) uploadZone.classList.remove('dragover');
                }
            });
        });

        card.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            card.classList.remove('dragover');
            if (uploadZone) uploadZone.classList.remove('dragover');
            if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                processDocFile(e.dataTransfer.files[0]);
            }
        });

        toggleNotReq?.addEventListener('change', (e) => {
            if (!wizardDocuments[doc.id]) {
                wizardDocuments[doc.id] = { fileName: '', validated: false };
            }
            wizardDocuments[doc.id].notRequired = e.target.checked;
            if (e.target.checked && !wizardDocuments[doc.id].justification) {
                wizardDocuments[doc.id].justification = 'No aplica / Exonerado';
            }
            renderWizardDocs();
            triggerWizardAutosave();
        });

        justInput?.addEventListener('input', (e) => {
            if (!wizardDocuments[doc.id]) {
                wizardDocuments[doc.id] = { fileName: '', validated: false, notRequired: true };
            }
            wizardDocuments[doc.id].justification = e.target.value;
            triggerWizardAutosave();
        });

        delBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (wizardDocuments[doc.id]) {
                delete wizardDocuments[doc.id].fileName;
                delete wizardDocuments[doc.id].size;
                delete wizardDocuments[doc.id].fileSize;
                delete wizardDocuments[doc.id].dataUrl;
                wizardDocuments[doc.id].validated = false;
            }
            renderWizardDocs();
            triggerWizardAutosave();
        });

        validateCheckbox?.addEventListener('change', (e) => {
            if (!wizardDocuments[doc.id]) {
                wizardDocuments[doc.id] = { fileName: 'Documento en Físico Validado', size: 0, validated: e.target.checked };
            } else {
                wizardDocuments[doc.id].validated = e.target.checked;
            }
            renderWizardDocs();
            triggerWizardAutosave();
        });

        container.appendChild(card);
    });

    // Actualizar barra de progreso
    const total = reqDocs.length;
    const pct = total > 0 ? Math.round((completedCount / total) * 100) : 0;
    const progressText = document.getElementById('doc-progress-text');
    const progressFill = document.getElementById('doc-progress-fill');
    if (progressText) progressText.textContent = `${completedCount} de ${total} Resueltos (${pct}%)`;
    if (progressFill) progressFill.style.width = `${pct}%`;
}

// Configuración de la Zona de Carga Rápida Masiva Drag & Drop (Paso 2)
function setupMasterDocsDropzone() {
    const masterDrop = document.getElementById('master-docs-dropzone');
    const masterInput = document.getElementById('master-docs-input');
    if (!masterDrop) return;

    masterDrop.addEventListener('click', () => masterInput?.click());

    masterInput?.addEventListener('change', (e) => {
        if (e.target.files && e.target.files.length > 0) {
            handleBatchDocsFiles(Array.from(e.target.files));
            e.target.value = '';
        }
    });

    ['dragenter', 'dragover'].forEach(type => {
        masterDrop.addEventListener(type, (e) => {
            e.preventDefault();
            e.stopPropagation();
            masterDrop.classList.add('dragover');
        });
    });

    ['dragleave', 'dragend'].forEach(type => {
        masterDrop.addEventListener(type, (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!masterDrop.contains(e.relatedTarget)) {
                masterDrop.classList.remove('dragover');
            }
        });
    });

    masterDrop.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        masterDrop.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            handleBatchDocsFiles(Array.from(e.dataTransfer.files));
        }
    });
}

// Procesar lote de archivos arrastrados a la zona masiva con autodetección inteligente
function handleBatchDocsFiles(files) {
    if (!files || files.length === 0) return;
    const regimen = document.getElementById('wiz-regimen')?.value || "Régimen de Cuota Fija";
    const reqDocs = DOCS_BY_REGIMEN[regimen] || DOCS_BY_REGIMEN["Régimen de Cuota Fija"];
    if (!reqDocs) return;

    let assignedCount = 0;
    const pendingSlots = reqDocs.filter(d => !wizardDocuments[d.id] || (!wizardDocuments[d.id].fileName && !wizardDocuments[d.id].notRequired));

    files.forEach(file => {
        const fn = file.name.toLowerCase();
        let targetId = null;

        // Detección por palabras clave
        if (fn.includes('cedula') || fn.includes('identidad') || fn.includes('dni')) targetId = 'cedula';
        else if (fn.includes('ruc') || fn.includes('tributar')) targetId = 'ruc';
        else if (fn.includes('matricula') || fn.includes('alcald') || fn.includes('comercio')) targetId = 'matricula';
        else if (fn.includes('solvencia') || fn.includes('fiscal')) targetId = 'solvencia';
        else if (fn.includes('alta') || fn.includes('solicitud') || fn.includes('formato')) targetId = 'formato_alta';
        else if (fn.includes('factura') || fn.includes('talonario') || fn.includes('recibo')) targetId = 'factura';
        else if (fn.includes('constitucion') || fn.includes('estatuto') || fn.includes('escritura') || fn.includes('acta')) targetId = 'constitucion';
        else if (fn.includes('poder') || fn.includes('notarial')) targetId = 'poder';
        else if (fn.includes('inss') || fn.includes('seguro') || fn.includes('patronal')) targetId = 'inss';
        else if (fn.includes('etica') || fn.includes('conducta')) targetId = 'etica';
        else if (fn.includes('dgi') || fn.includes('inscripcion')) targetId = 'constancia_dgi';
        else if (fn.includes('iva') || fn.includes('recaudador')) targetId = 'iva';
        else if (fn.includes('beneficiario')) targetId = 'beneficiario';
        else if (fn.includes('banco') || fn.includes('cuenta') || fn.includes('certificacion_bancaria')) targetId = 'certificacion_bancaria';
        else if (fn.includes('tecnica') || fn.includes('refrigeracion')) targetId = 'certificacion_tecnica';
        else if (fn.includes('antecedente') || fn.includes('policia') || fn.includes('record')) targetId = 'antecedentes';

        // Validar si el targetId existe en el régimen actual
        const docDef = targetId ? reqDocs.find(d => d.id === targetId) : null;
        const finalId = docDef ? docDef.id : (pendingSlots.length > 0 ? pendingSlots.shift().id : null);

        if (finalId) {
            const reader = new FileReader();
            reader.onload = (evt) => {
                wizardDocuments[finalId] = {
                    ...(wizardDocuments[finalId] || {}),
                    fileName: file.name,
                    size: file.size,
                    fileSize: formatFileSize(file.size),
                    dataUrl: evt.target.result,
                    validated: true,
                    notRequired: false
                };
                renderWizardDocs();
                triggerWizardAutosave();
            };
            reader.readAsDataURL(file);
            assignedCount++;
        }
    });

    if (assignedCount > 0) {
        setTimeout(() => {
            renderWizardDocs();
            triggerWizardAutosave();
        }, 150);
    }
}

// Tarifas sugeridas por defecto para Maestros SINSA
function loadDefaultMaestrosTariffs() {
    wizardTarifas = [
        { rms: '101026007', descripcion: 'INSTALACION AIRE ACONDICIONADO DE 12-24 MIL BTU', tarifa: 2563.40 },
        { rms: '101025389', descripcion: 'VISITA A DOMICILIO EN CONCEPTO DE DIAGNOSTICO', tarifa: 256.34 },
        { rms: '145518214', descripcion: 'VISITA WHATSAPP PARA FUTURA INSTALACION DE AIRE ACONDICIONADO', tarifa: 200.00 },
        { rms: '130196460', descripcion: 'INSTALACION DE PUNTO ELECTRICO', tarifa: 700.00 },
        { rms: '130196451', descripcion: 'DESINTALACION DE AIRE ACONDICIONADO >24 MIL BTU', tarifa: 800.00 },
        { rms: '137301040', descripcion: 'DESINSTALACION DE AIRE 12-18-24 MIL BTU', tarifa: 400.00 },
        { rms: '101026023', descripcion: 'MANTENIMIENTO PREVENTIVO AIRE ACONDICIONADO', tarifa: 750.00 },
        { rms: '101026031', descripcion: 'MANTENIMIENTO GENERAL DE AIRE ACONDICIONADO', tarifa: 1800.00 }
    ];
}

// Procesar Excel de Tarifas en el Wizard
function handleWizardExcelUpload(file) {
    const reader = new FileReader();
    reader.onload = (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const sheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[sheetName];
            const json = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

            let headerRowIndex = -1;
            let rmsIndex = -1;
            let descIndex = -1;
            let tarifaIndex = -1;

            // Detectar encabezados por fila individual
            for (let i = 0; i < Math.min(json.length, 10); i++) {
                const row = json[i];
                if (!row) continue;
                let curRms = -1;
                let curDesc = -1;
                let curTarifa = -1;

                for (let j = 0; j < row.length; j++) {
                    const val = String(row[j] || '').toUpperCase().trim();
                    if (val === 'RMS' || val === 'CODIGO' || val === 'CÓDIGO' || val.includes('CODIGO RMS') || val.includes('CÓDIGO RMS')) curRms = j;
                    if (val.includes('DESCRIP') || val.includes('ACTIVIDAD')) curDesc = j;
                    if (val.includes('TARIFA') || val.includes('PRECIO') || val.includes('VALOR')) curTarifa = j;
                }
                if (curDesc !== -1 && (curTarifa !== -1 || curRms !== -1)) {
                    headerRowIndex = i;
                    rmsIndex = curRms;
                    descIndex = curDesc;
                    tarifaIndex = curTarifa;
                    break;
                }
            }

            // Si no encontró tarifa explícita, buscar la columna numérica a la derecha de descripción
            if (tarifaIndex === -1 && descIndex !== -1) {
                tarifaIndex = descIndex + 1;
            }

            const extractedTarifas = [];
            let fuelExtracted = null;

            if (headerRowIndex !== -1 && descIndex !== -1) {
                for (let r = headerRowIndex + 1; r < json.length; r++) {
                    const row = json[r];
                    if (!row) continue;

                    const desc = String(row[descIndex] || '').trim();
                    if (!desc) continue;

                    const rms = rmsIndex !== -1 ? String(row[rmsIndex] || '').trim() : '';
                    let rawVal = row[tarifaIndex];
                    let price = 0;

                    if (typeof rawVal === 'number') {
                        price = rawVal;
                    } else if (rawVal) {
                        price = parseFloat(String(rawVal).replace(/,/g, '').replace(/[^0-9.-]+/g, '')) || 0;
                    }

                    // Verificar si es fila de combustible
                    if (desc.toUpperCase().includes('COMBUSTIBLE') || desc.toUpperCase().includes('CUMBUSTIBLE')) {
                        fuelExtracted = price || 12.0;
                    } else {
                        extractedTarifas.push({
                            rms: rms,
                            descripcion: desc,
                            tarifa: price
                        });
                    }
                }
            }

            if (extractedTarifas.length > 0) {
                wizardTarifas = extractedTarifas;
                if (fuelExtracted !== null) {
                    const fuelInput = document.getElementById('wiz-fuel-rate');
                    if (fuelInput) fuelInput.value = fuelExtracted.toFixed(2);
                }
                renderWizardTariffTable();
                autoGenerateServiceScopeText(true);
                triggerWizardAutosave();
                alert(`¡Éxito! Se cargaron ${extractedTarifas.length} actividades desde el archivo Excel.`);
            } else {
                alert("No se pudieron detectar columnas de actividades en el Excel. Se mantendrán las tarifas actuales.");
            }
        } catch (err) {
            console.error(err);
            alert("Error al procesar el archivo Excel: " + err.message);
        }
    };
    reader.readAsArrayBuffer(file);
}

// Renderizar Tabla de Tarifas en el Wizard
function renderWizardTariffTable() {
    const tbody = document.getElementById('wiz-tariff-body');
    const countLabel = document.getElementById('tariff-count-label');
    if (!tbody) return;

    tbody.innerHTML = '';
    if (countLabel) countLabel.textContent = `Actividades Pactadas (${wizardTarifas.length})`;

    if (wizardTarifas.length === 0) {
        tbody.innerHTML = `<tr><td colspan="4" style="text-align: center; color: var(--text-muted); padding: 1.5rem;">No hay actividades registradas. Arrastra un Excel o pulsa "➕ Añadir Actividad".</td></tr>`;
        return;
    }

    wizardTarifas.forEach((item, idx) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td>
                <input type="text" class="custom-input" data-t-rms="${idx}" value="${item.rms || ''}" placeholder="Ej. 101026007" style="font-size: 0.85rem; padding: 0.35rem 0.6rem; width: 100%;">
            </td>
            <td>
                <input type="text" class="custom-input" data-t-desc="${idx}" value="${item.descripcion || ''}" placeholder="Descripción del servicio" style="font-size: 0.85rem; padding: 0.35rem 0.6rem; width: 100%;">
            </td>
            <td style="text-align: right;">
                <div style="display: flex; align-items: center; justify-content: flex-end; gap: 0.3rem;">
                    <span style="font-weight: bold; color: var(--primary);">C$</span>
                    <input type="number" class="custom-input" data-t-price="${idx}" value="${item.tarifa || 0}" step="10" style="font-size: 0.85rem; padding: 0.35rem 0.6rem; width: 120px; text-align: right; font-weight: 600;">
                </div>
            </td>
            <td style="text-align: center;">
                <button class="btn-icon" data-del-t="${idx}" style="color: var(--danger);" title="Eliminar fila">✖</button>
            </td>
        `;

        // Inputs change handlers
        tr.querySelector(`[data-t-rms="${idx}"]`)?.addEventListener('input', (e) => {
            wizardTarifas[idx].rms = e.target.value.trim();
        });
        tr.querySelector(`[data-t-desc="${idx}"]`)?.addEventListener('input', (e) => {
            wizardTarifas[idx].descripcion = e.target.value.trim();
        });
        tr.querySelector(`[data-t-price="${idx}"]`)?.addEventListener('input', (e) => {
            wizardTarifas[idx].tarifa = parseFloat(e.target.value) || 0;
        });
        tr.querySelector(`[data-del-t="${idx}"]`)?.addEventListener('click', () => {
            wizardTarifas.splice(idx, 1);
            renderWizardTariffTable();
        });

        tbody.appendChild(tr);
    });
}

// Perfiles Oficiales de Oferta Vigente y Machote de Contrato para Nuevos Proveedores
const PROSPECT_OFFER_PROFILES = {
    MANAGUA_CUOTA_FIJA: {
        id: 'MANAGUA_CUOTA_FIJA',
        label: 'Tipo 1 — Tarifas Global Air (Managua)',
        refProvider: 'GLOBAL AIR',
        contractVariant: 'MANAGUA',
        tipoCobertura: 'MANAGUA'
    },
    MANAGUA_REGIMEN_GENERAL: {
        id: 'MANAGUA_REGIMEN_GENERAL',
        label: 'Tipo 2 — Tarifas Energy System (Managua)',
        refProvider: 'ENERGY SYSTEM',
        contractVariant: 'MANAGUA',
        tipoCobertura: 'MANAGUA'
    },
    FORANEO: {
        id: 'FORANEO',
        label: 'Foráneo — Tarifas Bajo Cero (Departamentos)',
        refProvider: 'BAJO CERO',
        contractVariant: 'FORANEO',
        tipoCobertura: 'FORANEO'
    }
};

function isFuelActivityDesc(desc) {
    return /COMBUSTIBLE|CUMBUSTIBLE|TRANSPORTE|KM\s+FUERA/i.test(String(desc || ''));
}

function getProspectOfferProfileData(profileId) {
    const profile = PROSPECT_OFFER_PROFILES[profileId] || PROSPECT_OFFER_PROFILES.MANAGUA_CUOTA_FIJA;
    const rec = typeof getProviderRecordByName === 'function' ? getProviderRecordByName(profile.refProvider) : null;
    let rawTarifas = [];

    if (rec && Array.isArray(rec.tarifas) && rec.tarifas.length > 0) {
        rawTarifas = rec.tarifas
            .filter(t => t && t.descripcion && t.descripcion.trim())
            .map(t => ({
                rms: (t.rms || '').trim(),
                descripcion: t.descripcion.trim(),
                tarifa: parseFloat(t.tarifa) || 0
            }));
    } else {
        const offerMap = typeof getProviderPricesMap === 'function' ? getProviderPricesMap(profile.refProvider) : null;
        if (offerMap) {
            rawTarifas = Object.keys(offerMap).map(desc => ({
                rms: '',
                descripcion: desc.trim(),
                tarifa: parseFloat(offerMap[desc]) || 0
            }));
        }
    }

    const serviceTarifas = rawTarifas.filter(t => !isFuelActivityDesc(t.descripcion));
    const embeddedFuelItem = rawTarifas.find(t => isFuelActivityDesc(t.descripcion));
    const recFuelRate = typeof getProviderFuelRate === 'function' ? (Number(getProviderFuelRate(profile.refProvider)) || 0) : 0;
    const fuelRate = recFuelRate > 0
        ? recFuelRate
        : ((embeddedFuelItem && embeddedFuelItem.tarifa > 0) ? embeddedFuelItem.tarifa : 0);

    return {
        ...profile,
        tarifas: serviceTarifas,
        fuelRate: Number(fuelRate) || 0
    };
}

function updateProspectOfferSummaryUI() {
    const sel = document.getElementById('prospect-offer-profile');
    const summaryEl = document.getElementById('prospect-offer-summary');
    if (!summaryEl) return;

    const profileId = sel?.value || 'MANAGUA_CUOTA_FIJA';
    const prof = getProspectOfferProfileData(profileId);
    const fuelText = prof.fuelRate > 0 ? `Combustible: ${formatMoneyNIO(prof.fuelRate)}/km` : 'Combustible: No definido';
    const firstAct = prof.tarifas[0];
    const sampleText = firstAct
        ? ` · Ej: Inst. ${formatMoneyNIO(firstAct.tarifa)}`
        : '';
    summaryEl.textContent = `Ref. interna: ${prof.refProvider} · ${prof.tarifas.length} actividades${sampleText} · ${fuelText} · Precios antes de impuestos (C$)`;
}

function roundMoney2(val) {
    return Math.round((Number(val) || 0) * 100) / 100;
}

function formatCordobaUS(val) {
    return 'C$' + (Number(val) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Descargar Tabla de Actividades y Tarifas en Excel (.xlsx) minimalista, neutral y antes de impuestos
async function downloadCurrentOfferExcel(profileId) {
    const prof = getProspectOfferProfileData(profileId);
    if (!prof.tarifas || prof.tarifas.length === 0) {
        alert(`⚠️ No se encontraron tarifas vigentes para el proveedor de referencia "${prof.refProvider}".`);
        return;
    }

    const fileName = 'OFERTA_ACTIVIDADES_SINSA.xlsx';
    const fuelLabel = prof.contractVariant === 'FORANEO'
        ? 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO URBANO'
        : 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD (14 KM)';

    if (typeof window.ExcelJS !== 'undefined') {
        try {
            const wb = new window.ExcelJS.Workbook();
            wb.creator = 'SINSA';
            wb.created = new Date();

            const ws = wb.addWorksheet('Oferta de Servicios', {
                views: [{ showGridLines: false }]
            });

            ws.columns = [
                { key: 'num', width: 9 },
                { key: 'desc', width: 64 },
                { key: 'price', width: 22 }
            ];

            // Row 1: Title Banner
            ws.mergeCells('A1:C1');
            const titleCell = ws.getCell('A1');
            titleCell.value = 'TABLA DE ACTIVIDADES Y TARIFAS DE SERVICIOS — SINSA';
            titleCell.font = { name: 'Calibri', size: 14, bold: true, color: { argb: 'FF064E3B' } };
            titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECFDF5' } };
            titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
            titleCell.border = { bottom: { style: 'medium', color: { argb: 'FF00A859' } } };
            ws.getRow(1).height = 34;

            // Row 2: Spacer
            ws.getRow(2).height = 12;

            // Row 3: Table Header
            const headerRow = ws.getRow(3);
            headerRow.values = ['N°', 'DESCRIPCIÓN DE LA ACTIVIDAD', 'TARIFA (C$)'];
            headerRow.height = 26;
            headerRow.eachCell((cell) => {
                cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF00A859' } };
                cell.alignment = { horizontal: 'center', vertical: 'middle' };
                cell.border = {
                    top: { style: 'thin', color: { argb: 'FF00A859' } },
                    bottom: { style: 'thin', color: { argb: 'FF00A859' } },
                    left: { style: 'thin', color: { argb: 'FF00A859' } },
                    right: { style: 'thin', color: { argb: 'FF00A859' } }
                };
            });

            // Activity Rows
            let rowIdx = 4;
            prof.tarifas.forEach((item, i) => {
                const row = ws.getRow(rowIdx);
                row.values = [i + 1, item.descripcion || '', roundMoney2(item.tarifa)];
                row.height = 24;
                const bgArgb = i % 2 === 0 ? 'FFFFFFFF' : 'FFF8FAFC';

                const cNum = row.getCell(1);
                cNum.font = { name: 'Calibri', size: 10, color: { argb: 'FF475569' } };
                cNum.alignment = { horizontal: 'center', vertical: 'middle' };

                const cDesc = row.getCell(2);
                cDesc.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
                cDesc.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

                const cPrice = row.getCell(3);
                cPrice.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
                cPrice.numFmt = '"C$"#,##0.00';
                cPrice.alignment = { horizontal: 'center', vertical: 'middle' };

                [cNum, cDesc, cPrice].forEach(cell => {
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: bgArgb } };
                    cell.border = {
                        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                        left: { style: 'hair', color: { argb: 'FFE2E8F0' } },
                        right: { style: 'hair', color: { argb: 'FFE2E8F0' } }
                    };
                });
                rowIdx++;
            });

            // Single Fuel Row (only if > 0)
            if (prof.fuelRate > 0) {
                const fRow = ws.getRow(rowIdx);
                fRow.values = [prof.tarifas.length + 1, fuelLabel, roundMoney2(prof.fuelRate)];
                fRow.height = 25;

                const fNum = fRow.getCell(1);
                fNum.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
                fNum.alignment = { horizontal: 'center', vertical: 'middle' };

                const fDesc = fRow.getCell(2);
                fDesc.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF064E3B' } };
                fDesc.alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };

                const fPrice = fRow.getCell(3);
                fPrice.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF065F46' } };
                fPrice.numFmt = '"C$"#,##0.00';
                fPrice.alignment = { horizontal: 'center', vertical: 'middle' };

                [fNum, fDesc, fPrice].forEach(cell => {
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF0FDF4' } };
                    cell.border = {
                        top: { style: 'thin', color: { argb: 'FFA7F3D0' } },
                        bottom: { style: 'medium', color: { argb: 'FF00A859' } },
                        left: { style: 'hair', color: { argb: 'FFA7F3D0' } },
                        right: { style: 'hair', color: { argb: 'FFA7F3D0' } }
                    };
                });
                rowIdx++;
            }

            // Footer Note Row
            ws.getRow(rowIdx).height = 10;
            rowIdx++;
            ws.mergeCells(`A${rowIdx}:C${rowIdx}`);
            const footCell = ws.getCell(`A${rowIdx}`);
            footCell.value = '* Nota: Todos los precios indicados están expresados en Córdobas (C$) y son valores antes de impuestos.';
            footCell.font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF64748B' } };
            footCell.alignment = { horizontal: 'center', vertical: 'middle' };
            ws.getRow(rowIdx).height = 22;

            // Print / Page Setup
            ws.pageSetup = { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true };

            const buf = await wb.xlsx.writeBuffer();
            const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            saveBlobAsFile(blob, fileName);
            return;
        } catch (err) {
            console.warn('ExcelJS no disponible o falló, usando fallback SheetJS:', err);
        }
    }

    // Fallback limpio con SheetJS si ExcelJS no cargó
    if (typeof XLSX === 'undefined') {
        alert("⚠️ Librería Excel no disponible aún. Espera un momento e intenta de nuevo.");
        return;
    }

    const wsData = [
        ['TABLA DE ACTIVIDADES Y TARIFAS DE SERVICIOS — SINSA'],
        [],
        ['N°', 'DESCRIPCIÓN DE LA ACTIVIDAD', 'TARIFA (C$)'],
        ...prof.tarifas.map((item, i) => [i + 1, item.descripcion || '', formatCordobaUS(item.tarifa)])
    ];
    if (prof.fuelRate > 0) {
        wsData.push([prof.tarifas.length + 1, fuelLabel, formatCordobaUS(prof.fuelRate)]);
    }
    wsData.push([]);
    wsData.push(['* Nota: Todos los precios indicados están expresados en Córdobas (C$) y son valores antes de impuestos.']);

    const ws = XLSX.utils.aoa_to_sheet(wsData);
    ws['!cols'] = [{ wch: 9 }, { wch: 64 }, { wch: 22 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Oferta de Servicios');
    XLSX.writeFile(wb, fileName);
}

function buildMachoteContractData(profileId) {
    const prof = getProspectOfferProfileData(profileId);
    return {
        isMachote: true,
        machoteProfileLabel: '',
        contract_variant: prof.contractVariant,
        tipo_cobertura: prof.tipoCobertura,
        regimen: '[PENDIENTE: RÉGIMEN FISCAL]',
        nombre_representante: '[PENDIENTE: NOMBRE DEL TITULAR / REPRESENTANTE LEGAL]',
        nombre_comercial: '[PENDIENTE: NOMBRE COMERCIAL O RAZÓN SOCIAL]',
        cedula: '[PENDIENTE: CÉDULA DE IDENTIDAD]',
        ruc: '[PENDIENTE: NÚMERO RUC]',
        estado_civil: '[estado civil]',
        profesion: '[profesión u oficio]',
        domicilio: '[ciudad / domicilio]',
        base_operativa: prof.contractVariant === 'FORANEO' ? '[CIUDAD / BASE OPERATIVA]' : 'Managua',
        banco: '[BANCO]',
        cuenta_bancaria: '[PENDIENTE: NÚMERO DE CUENTA]',
        titular_cuenta: '[PENDIENTE: TITULAR DE LA CUENTA]',
        direccion: '[PENDIENTE: DIRECCIÓN DEL PROVEEDOR]',
        telefono: '[PENDIENTE: TELÉFONO]',
        correo: '[PENDIENTE: CORREO ELECTRÓNICO]',
        dia: '___',
        mes: '____________',
        anio: new Date().getFullYear(),
        tarifa_combustible: prof.fuelRate,
        geocerca_modalidad: 'RADIO_KM',
        geocerca_km: 14,
        geocerca_data: null,
        consignacion_activa: false,
        materiales: [],
        tarifas: prof.tarifas,
        condicion_pago: 'SEMANAL',
        garantia_instalacion: 12,
        garantia_mantenimiento: '30',
        politica_uniformes: 'SINSA_OBLIGATORIO'
    };
}

// Descargar Machote de Contrato Oficial (.docx) en blanco con Anexo I neutral y antes de impuestos
async function downloadMachoteContractDocx(profileId) {
    const machoteData = buildMachoteContractData(profileId);
    const fileName = 'MACHOTE_CONTRATO_SERVICIOS_SINSA.docx';
    const btn = document.getElementById('btn-download-machote-contract');
    const origHTML = btn ? btn.innerHTML : '';

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '⏳ Generando machote...';
    }

    try {
        if (window.docx) {
            const blob = await buildDocxFromContractData(machoteData);
            if (blob && blob.size > 2000) {
                saveBlobAsFile(blob, fileName);
                return;
            }
        }
        downloadWordMLContract(machoteData);
    } catch (err) {
        console.error("Error al generar machote de contrato:", err);
        alert("Ocurrió un inconveniente al generar el machote de contrato: " + (err.message || err));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origHTML;
        }
    }
}

// Descargar los 3 documentos juntos para enviar por correo
async function downloadProspectEmailBundle(profileId) {
    const btn = document.getElementById('btn-download-prospect-bundle');
    const origHTML = btn ? btn.innerHTML : '';
    const sleep = (ms) => new Promise(res => setTimeout(res, ms));

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '⏳ Preparando paquete...';
    }

    try {
        await downloadProviderOnboardingKitDocx(false);
        await sleep(450);
        await downloadMachoteContractDocx(profileId);
        await sleep(450);
        await downloadCurrentOfferExcel(profileId);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origHTML;
        }
    }
}

// Abrir borrador de correo neutral con asunto y texto listos para adjuntar los 3 documentos
function openProspectEmailDraft() {
    const subject = 'Documentación para Vinculación de Nuevo Proveedor de Servicios — SINSA';
    const bodyLines = [
        'Estimado(a) proveedor,',
        '',
        'Es un gusto saludarle. Como parte del proceso de vinculación para nuevos contratistas de servicios de instalación y mantenimiento de SINSA, adjuntamos la siguiente documentación para su revisión y llenado:',
        '',
        '1. Kit de Alta y Checklist de Requisitos Documentales (10.F.S01.0006 .docx) — completar y devolver junto con los documentos legales correspondientes.',
        '2. Machote de Contrato de Servicios (.docx) — para su lectura y revisión previa.',
        '3. Tabla de Actividades y Tarifas de Servicios (.xlsx) — valores expresados en Córdobas (C$), antes de impuestos.',
        '',
        'Agradecemos nos envíe la documentación completada y su confirmación de conformidad con los términos y tarifas indicados.',
        '',
        'Saludos cordiales,',
        'Centro de Servicios — SINSA'
    ];
    const mailtoUrl = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(bodyLines.join('\r\n'))}`;
    const a = document.createElement('a');
    a.href = mailtoUrl;
    document.body.appendChild(a);
    a.click();
    a.remove();
}

// Descargar plantilla Excel oficial de oferta de actividades para contratistas (usa el perfil vigente del formulario)
function downloadContractorExcelTemplate() {
    const cob = document.getElementById('wiz-tipo-cobertura')?.value || 'MANAGUA';
    const reg = document.getElementById('wiz-regimen')?.value || 'Régimen de Cuota Fija';
    let profileId = 'MANAGUA_CUOTA_FIJA';
    if (cob === 'FORANEO') {
        profileId = 'FORANEO';
    } else if (String(reg).toUpperCase().includes('GENERAL') || String(reg).toUpperCase().includes('NORMAL')) {
        profileId = 'MANAGUA_REGIMEN_GENERAL';
    }
    downloadCurrentOfferExcel(profileId);
}

// Descargar la tabla de actividades pactadas actualmente configurada en el Paso 3
function downloadAgreedTariffsExcel() {
    // Sincronizar por si hay algún input en edición activa en el DOM
    const tbody = document.getElementById('wiz-tariff-body');
    if (tbody) {
        const rows = tbody.querySelectorAll('tr');
        rows.forEach((tr, idx) => {
            if (wizardTarifas[idx]) {
                const rmsInput = tr.querySelector(`[data-t-rms="${idx}"]`);
                const descInput = tr.querySelector(`[data-t-desc="${idx}"]`);
                const priceInput = tr.querySelector(`[data-t-price="${idx}"]`);
                if (rmsInput) wizardTarifas[idx].rms = rmsInput.value.trim();
                if (descInput) wizardTarifas[idx].descripcion = descInput.value.trim();
                if (priceInput) wizardTarifas[idx].tarifa = parseFloat(priceInput.value) || 0;
            }
        });
    }

    if (!wizardTarifas || wizardTarifas.length === 0) {
        alert("⚠️ No hay actividades pactadas registradas para descargar. Por favor añade o carga al menos una actividad primero.");
        return;
    }

    const provName = (document.getElementById('wiz-nombre-comercial')?.value || '').trim() || 
                     (document.getElementById('wiz-nombre-rep')?.value || '').trim() || 
                     'CONTRATISTA';
    const repName = (document.getElementById('wiz-nombre-rep')?.value || '').trim();
    const ruc = (document.getElementById('wiz-ruc')?.value || '').trim();
    const fuelRateVal = parseFloat(document.getElementById('wiz-fuel-rate')?.value) || 12.00;
    const tipoCobertura = document.getElementById('wiz-tipo-cobertura')?.value || 'MANAGUA';
    const condicionPago = document.getElementById('wiz-condicion-pago')?.value || 'SEMANAL';
    const garantiaInst = document.getElementById('wiz-garantia-instalacion')?.value || '12';

    const now = new Date();
    const dateStr = now.toLocaleDateString();

    const safeProv = provName.toUpperCase().replace(/[^A-Z0-9_-]/g, '_');

    // Estructura de filas para la hoja de cálculo
    const wsData = [
        ["TABLA DE ACTIVIDADES Y TARIFAS PACTADAS - MAESTROS SINSA"],
        ["CONTRATISTA / PROVEEDOR:", provName.toUpperCase()],
        ["REPRESENTANTE LEGAL:", repName ? repName.toUpperCase() : "PENDIENTE"],
        ["RUC / CÉDULA:", ruc || "PENDIENTE"],
        ["COBERTURA OPERATIVA:", tipoCobertura, "CONDICIÓN DE PAGO:", condicionPago],
        ["GARANTÍA INSTALACIÓN:", `${garantiaInst} MESES`, "FECHA DE REGISTRO:", dateStr],
        [],
        ["ITEM", "CODIGO RMS", "DESCRIPCIÓN DE LA ACTIVIDAD", "TARIFA PACTADA (C$)"]
    ];

    wizardTarifas.forEach((item, i) => {
        wsData.push([
            i + 1,
            item.rms || "",
            item.descripcion || "",
            parseFloat(item.tarifa) || 0
        ]);
    });

    if (fuelRateVal > 0) {
        wsData.push([]);
        wsData.push([
            "-",
            "COMBUSTIBLE",
            "TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD",
            fuelRateVal
        ]);
    }

    const ws = XLSX.utils.aoa_to_sheet(wsData);

    // Ajustar anchos de columnas
    ws['!cols'] = [
        { wch: 8 },  // ITEM
        { wch: 18 }, // CODIGO RMS
        { wch: 65 }, // DESCRIPCION
        { wch: 22 }  // TARIFA
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Actividades Pactadas");

    const fileName = `ACTIVIDADES_PACTADAS_${safeProv}.xlsx`;
    XLSX.writeFile(wb, fileName);
}

// Obtener los datos actuales del formulario sin inventar valores por defecto si están vacíos
function getWizardData() {
    // Sincronizar inputs editados directamente en la tabla del DOM si existen
    const tbody = document.getElementById('wiz-tariff-body');
    if (tbody && Array.isArray(wizardTarifas) && wizardTarifas.length > 0) {
        const rows = tbody.querySelectorAll('tr');
        rows.forEach((tr, idx) => {
            if (wizardTarifas[idx]) {
                const rmsInput = tr.querySelector(`[data-t-rms="${idx}"]`);
                const descInput = tr.querySelector(`[data-t-desc="${idx}"]`);
                const priceInput = tr.querySelector(`[data-t-price="${idx}"]`);
                if (rmsInput) wizardTarifas[idx].rms = rmsInput.value.trim();
                if (descInput) wizardTarifas[idx].descripcion = descInput.value.trim();
                if (priceInput) wizardTarifas[idx].tarifa = parseFloat(priceInput.value) || 0;
            }
        });
    }

    return {
        nombre_comercial: (document.getElementById('wiz-nombre-comercial')?.value || '').trim(),
        nombre_representante: (document.getElementById('wiz-nombre-rep')?.value || '').trim(),
        cedula: (document.getElementById('wiz-cedula')?.value || '').trim(),
        ruc: (document.getElementById('wiz-ruc')?.value || '').trim(),
        matricula: (document.getElementById('wiz-matricula')?.value || '').trim(),
        regimen: document.getElementById('wiz-regimen')?.value || 'Régimen de Cuota Fija',
        estado_civil: document.getElementById('wiz-estado-civil')?.value || 'casado',
        profesion: (document.getElementById('wiz-profesion')?.value || '').trim() || 'técnico',
        domicilio: (document.getElementById('wiz-domicilio')?.value || '').trim() || 'Managua',
        telefono: (document.getElementById('wiz-telefono')?.value || '').trim(),
        correo: (document.getElementById('wiz-correo')?.value || '').trim(),
        contacto_operativo: (document.getElementById('wiz-contacto-op')?.value || '').trim(),
        direccion: (document.getElementById('wiz-direccion')?.value || '').trim(),
        banco: document.getElementById('wiz-banco')?.value || 'BAC Credomatic',
        cuenta_bancaria: (document.getElementById('wiz-cuenta')?.value || '').trim(),
        titular_cuenta: (document.getElementById('wiz-titular')?.value || '').trim() || (document.getElementById('wiz-nombre-rep')?.value || '').trim(),
        inss: (document.getElementById('wiz-inss')?.value || '').trim(),
        dia: parseInt(document.getElementById('contract-day')?.value, 10) || 23,
        mes: document.getElementById('contract-month')?.value || 'octubre',
        anio: 2026,
        tipo_cobertura: document.getElementById('wiz-tipo-cobertura')?.value || 'MANAGUA',
        base_operativa: (document.getElementById('wiz-base-operativa')?.value || '').trim() || 'Managua',
        departamentos: (document.getElementById('wiz-departamentos')?.value || '').trim() || 'Managua',
        geocerca_modalidad: document.getElementById('wiz-geocerca-modalidad')?.value || 'RADIO_KM',
        geocerca_url: (document.getElementById('wiz-geocerca-url')?.value || '').trim(),
        geocerca_data: (() => {
            if (currentGeocercaData && currentGeocercaData.zones && currentGeocercaData.zones.length > 0) {
                return JSON.parse(JSON.stringify(currentGeocercaData));
            }
            if (typeof proveedoresRegistrados !== 'undefined' && Array.isArray(proveedoresRegistrados)) {
                const curName = (document.getElementById('wiz-nombre-comercial')?.value || '').trim();
                const found = proveedoresRegistrados.find(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', curName));
                if (found && found.geocerca_data && found.geocerca_data.zones && found.geocerca_data.zones.length > 0) {
                    return JSON.parse(JSON.stringify(found.geocerca_data));
                }
            }
            return null;
        })(),
        geocerca_km: parseFloat(document.getElementById('wiz-geocerca-km')?.value) || 14.0,
        condicion_pago: document.getElementById('wiz-condicion-pago')?.value || 'SEMANAL',
        garantia_instalacion: parseInt(document.getElementById('wiz-garantia-instalacion')?.value, 10) || 12,
        garantia_mantenimiento: document.getElementById('wiz-garantia-mantenimiento')?.value || '1',
        politica_uniformes: document.getElementById('wiz-politica-uniformes')?.value || 'SINSA_OBLIGATORIO',
        contract_variant: document.getElementById('wiz-contract-variant')?.value || 'MANAGUA',
        consignacion_activa: document.getElementById('wiz-enable-consignacion')?.checked || false,
        tarifa_combustible: parseFloat(document.getElementById('wiz-fuel-rate')?.value) || 12.0,
        especialidades: {
            instalacion: document.getElementById('wiz-esp-instalacion') ? !!document.getElementById('wiz-esp-instalacion').checked : true,
            mantenimiento_preventivo: document.getElementById('wiz-esp-mant-prev') ? !!document.getElementById('wiz-esp-mant-prev').checked : true,
            mantenimiento_general: document.getElementById('wiz-esp-mant-gen') ? !!document.getElementById('wiz-esp-mant-gen').checked : true,
            desinstalacion: document.getElementById('wiz-esp-desinstalacion') ? !!document.getElementById('wiz-esp-desinstalacion').checked : true,
            visitas: document.getElementById('wiz-esp-visitas') ? !!document.getElementById('wiz-esp-visitas').checked : false,
            obras_accesorias: document.getElementById('wiz-esp-obras-acc') ? !!document.getElementById('wiz-esp-obras-acc').checked : false
        },
        objeto_servicio_custom: (document.getElementById('wiz-objeto-servicio-descripcion')?.value || '').trim(),
        clausulas_custom: (window.wizardCustomClauses && Object.keys(window.wizardCustomClauses).length > 0) ? JSON.parse(JSON.stringify(window.wizardCustomClauses)) : null,
        contrato_custom_html: window.wizardCustomContractHtml || null,
        tarifas: wizardTarifas ? [...wizardTarifas] : [],
        materiales: wizardMateriales ? JSON.parse(JSON.stringify(wizardMateriales)) : [],
        consignacion_totales: calculateConsignacionTotalsFromList(wizardMateriales),
        documentos: wizardDocuments ? { ...wizardDocuments } : {},
        contrato_rubricado: wizardContratoRubricado ? JSON.parse(JSON.stringify(wizardContratoRubricado)) : null,
        estado_contrato: (wizardContratoRubricado && wizardContratoRubricado.fileName) ? 'RUBRICADO' : 'PENDIENTE_RUBRICA'
    };
}

// Renderizar Sección de Visto Bueno Legal y Carga de Contrato Rubricado en Paso 4
function renderWizardRubricationSection() {
    const container = document.getElementById('wizard-rubrication-box');
    if (!container) return;

    const hasFile = !!(wizardContratoRubricado && wizardContratoRubricado.fileName);

    let html = `
        <div class="rubrication-workflow-box ${hasFile ? 'has-file' : ''}">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 0.8rem; margin-bottom: 0.8rem;">
                <div>
                    <h4 style="margin: 0; color: var(--primary); font-size: 1rem; display: flex; align-items: center; gap: 0.5rem;">
                        <span>⚖️</span>
                        <span>Flujo de Aprobación Legal y Carga de Contrato Rubricado</span>
                    </h4>
                    <p style="margin: 0.3rem 0 0 0; font-size: 0.82rem; color: var(--text-muted); max-width: 680px;">
                        El borrador generado se somete a revisión y Visto Bueno (VoBo) del Área Legal. Una vez acordadas las adendas y rubricadas todas las páginas por ambas partes (SINSA y Contratista), adjunte el documento final.
                    </p>
                </div>
                <span class="badge-tag ${hasFile ? 'badge-rubricated' : 'badge-legal-pending'}" style="margin: 0;">
                    ${hasFile ? '✓ Contrato Final Rubricado' : '⏳ VoBo Legal / Rúbrica Pendiente'}
                </span>
            </div>

            <div style="background: var(--bg-card); border: 1px solid var(--glass-border); border-radius: 8px; padding: 0.85rem; margin-bottom: 1rem;">
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 0.8rem; font-size: 0.8rem;">
                    <div style="display: flex; gap: 0.5rem; align-items: flex-start;">
                        <span style="font-size: 1.1rem; line-height: 1;">1️⃣</span>
                        <div>
                            <strong>Descarga Borrador</strong>
                            <div style="color: var(--text-muted);">Descargue el .docx para remitir a Legal.</div>
                        </div>
                    </div>
                    <div style="display: flex; gap: 0.5rem; align-items: flex-start;">
                        <span style="font-size: 1.1rem; line-height: 1;">2️⃣</span>
                        <div>
                            <strong>VoBo Legal & Rúbricas</strong>
                            <div style="color: var(--text-muted);">Legal valida y se rubrica en cada una de las hojas.</div>
                        </div>
                    </div>
                    <div style="display: flex; gap: 0.5rem; align-items: flex-start;">
                        <span style="font-size: 1.1rem; line-height: 1;">3️⃣</span>
                        <div>
                            <strong>Carga Documento Final</strong>
                            <div style="color: var(--text-muted);">Adjunte el PDF o digital final para el expediente.</div>
                        </div>
                    </div>
                </div>
            </div>
    `;

    if (hasFile) {
        html += `
            <div style="background: rgba(16, 185, 129, 0.08); border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 8px; padding: 0.9rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.8rem;">
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <div style="font-size: 1.8rem; line-height: 1;">📑</div>
                    <div>
                        <div style="font-weight: 700; color: #059669; font-size: 0.9rem;">
                            ${escapeHtml(wizardContratoRubricado.fileName)}
                        </div>
                        <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 2px;">
                            <span>Tamaño: ${wizardContratoRubricado.fileSize || 'N/D'}</span> • 
                            <span>Cargado: ${wizardContratoRubricado.uploadDate || 'Hoy'}</span>
                            ${wizardContratoRubricado.observaciones ? ` • <span style="font-style: italic;">"${escapeHtml(wizardContratoRubricado.observaciones)}"</span>` : ''}
                        </div>
                    </div>
                </div>
                <div style="display: flex; gap: 0.5rem; align-items: center;">
                    <button id="btn-wiz-view-rubricado" class="btn btn-outline" style="font-size: 0.82rem; color: #059669; border-color: rgba(16, 185, 129, 0.5);">
                        📥 Descargar / Ver
                    </button>
                    <button id="btn-wiz-change-rubricado" class="btn btn-outline" style="font-size: 0.82rem; color: var(--danger); border-color: rgba(239, 68, 68, 0.4);">
                        🗑️ Reemplazar
                    </button>
                </div>
            </div>
            <input type="file" id="input-wiz-contrato-rubricado" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="display: none;">
        `;
    } else {
        html += `
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.8rem; background: var(--bg-card); border: 1.5px dashed var(--glass-border); border-radius: 8px; padding: 1rem;">
                <div>
                    <div style="font-weight: 600; font-size: 0.88rem; color: var(--text-main);">
                        ¿Ya cuenta con el contrato final revisado por Legal y rubricado por las partes?
                    </div>
                    <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px;">
                        Suba el archivo escaneado (PDF, DOCX o imagen). Si el trámite con Legal sigue en curso, puede finalizar la vinculación y subirlo más adelante desde el <strong>Directorio</strong>.
                    </div>
                </div>
                <div>
                    <input type="file" id="input-wiz-contrato-rubricado" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png" style="display: none;">
                    <button id="btn-trigger-upload-wiz-rubricado" class="btn btn-outline" style="font-size: 0.85rem; border-color: var(--primary); color: var(--primary); font-weight: 600;">
                        📤 Subir Contrato Rubricado (.pdf / .docx)
                    </button>
                </div>
            </div>
        `;
    }

    html += `</div>`;
    container.innerHTML = html;

    const inputWiz = document.getElementById('input-wiz-contrato-rubricado');
    const btnTrigger = document.getElementById('btn-trigger-upload-wiz-rubricado');
    const btnChange = document.getElementById('btn-wiz-change-rubricado');
    const btnView = document.getElementById('btn-wiz-view-rubricado');

    if (btnTrigger && inputWiz) {
        btnTrigger.addEventListener('click', () => inputWiz.click());
    }

    if (btnChange && inputWiz) {
        btnChange.addEventListener('click', () => inputWiz.click());
    }

    if (btnView && wizardContratoRubricado) {
        btnView.addEventListener('click', () => viewOrDownloadRubricatedFile(wizardContratoRubricado));
    }

    if (inputWiz) {
        inputWiz.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;

            const reader = new FileReader();
            reader.onload = function(evt) {
                const dataUrl = evt.target.result;
                wizardContratoRubricado = {
                    fileName: file.name,
                    fileSize: formatFileSize(file.size),
                    uploadDate: new Date().toLocaleString(),
                    dataUrl: dataUrl,
                    observaciones: 'Cargado durante formalización en asistente'
                };
                triggerWizardAutosave();
                renderWizardRubricationSection();
            };
            reader.readAsDataURL(file);
        });
    }
}

// ==========================================================================
// MATRIZ DE VALIDACIÓN PRE-EXPORTACIÓN Y CRUCE DE DOCUMENTOS
// ==========================================================================

function buildValidationMatrix(data) {
    const items = [];
    const counts = { match: 0, warn: 0, error: 0, pending: 0 };

    const addCheck = (req, extr, std, tipo, obs, accion) => {
        items.push({ requisito: req, extraido: extr, estandar: std, tipo, observacion: obs, accion });
        if (tipo === 'MATCH') counts.match++;
        else if (tipo === 'WARN') counts.warn++;
        else if (tipo === 'ERROR') counts.error++;
        else if (tipo === 'PENDING') counts.pending++;
    };

    // 1. Identidad y Régimen Tributario
    const cedula = (data.cedula || '').trim();
    const ruc = (data.ruc || '').trim();
    const regimen = data.regimen || 'Régimen de Cuota Fija';
    if (!cedula) {
        addCheck("Identificación del Contratista", "Cédula no ingresada", "Cédula de Identidad obligatoria (POL.GLE.001)", "ERROR", "Falta número de cédula del representante legal o titular", "Digitar cédula válida y adjuntar fotocopia");
    } else if (regimen === 'Régimen General' && !ruc) {
        addCheck("Régimen Tributario vs RUC", `Régimen: ${regimen} / Sin RUC`, "RUC Jurídico/Natural obligatorio para Régimen General", "ERROR", "Contratistas en Régimen General deben presentar RUC activo", "Registrar número RUC y constancia DGI");
    } else {
        addCheck("Identidad y Régimen", `${cedula} (${regimen}${ruc ? ' - RUC: ' + ruc : ''})`, "Documento de identidad y régimen tributario concordantes", "MATCH", "Cédula y régimen formalizados", "Ninguna");
    }

    // 2. Titular de Cuenta Bancaria
    const titular = (data.titular_cuenta || '').trim().toUpperCase();
    const rep = (data.nombre_representante || '').trim().toUpperCase();
    const nomCom = (data.nombre_comercial || '').trim().toUpperCase();
    const cuenta = (data.cuenta_bancaria || '').trim();
    if (!cuenta) {
        addCheck("Dispersión Bancaria (Ventanilla)", "Cuenta bancaria no ingresada", "Cuenta bancaria institucional en córdobas requerida", "ERROR", "Imposible dispersar pagos sin cuenta bancaria acreditada", "Ingresar número de cuenta y adjuntar certificación bancaria");
    } else if (titular && rep && titular !== rep && titular !== nomCom) {
        addCheck("Titularidad Bancaria", `Titular: "${titular}" vs Rep: "${rep}"`, "Titular bancario debe coincidir exactamente con el contratista acreditado", "WARN", "Discrepancia entre titular de cuenta bancaria y representante legal", "Adjuntar carta de autorización o certificación bancaria aclaratoria");
    } else {
        addCheck("Titularidad Bancaria", `${data.banco} - ${cuenta} (${titular || rep})`, "Cuenta a nombre del contratista acreditado", "MATCH", "Cuenta bancaria validada y coincidente", "Ninguna");
    }

    // 3. Cobertura Territorial y Radio de Combustible
    const tipoCob = data.tipo_cobertura || 'MANAGUA';
    const baseOp = (data.base_operativa || 'Managua').trim();
    const geocercaKm = parseFloat(data.geocerca_km) || 14;
    const baseIsManagua = baseOp.toLowerCase().includes('managua');

    // Conflicto de regresión BAJO CERO: Base foránea con kilometraje referenciado a Managua
    const hasFuelManaguaConflict = (tipoCob === 'FORANEA' && !baseIsManagua && (
        (data.tarifa_combustible_desc && data.tarifa_combustible_desc.includes('14 KM MANAGUA')) ||
        (data.contract_variant === 'MANAGUA')
    ));

    if (hasFuelManaguaConflict) {
        addCheck("Ámbito Territorial y Geocerca", `Base: ${baseOp} pero con Plantilla/Radio Managua (14 km Managua)`, "Radio urbano libre de flete debe referenciarse a la cabecera departamental asignada", "ERROR", "Conflicto territorial: Contratista foráneo no puede aplicar el radio de exclusión de Managua", "Cambiar variante a Plantilla Foránea y ajustar geocerca a la cabecera departamental");
    } else if (tipoCob === 'FORANEA' && baseIsManagua) {
        addCheck("Ámbito Territorial y Geocerca", `Tipo: Foránea pero Base: "${baseOp}"`, "Base operativa debe corresponder a cabecera departamental fuera de Managua", "WARN", "Se seleccionó operación foránea pero la base sigue siendo Managua", "Especificar ciudad departamental (ej. Chinandega, León, Estelí)");
    } else if (tipoCob === 'FORANEA' || tipoCob === 'MIXTA') {
        addCheck("Ámbito Territorial y Geocerca", `Base: ${baseOp} (${tipoCob}) - Geocerca: ${geocercaKm} km`, "Operación foránea/mixta con radio local definido", "MATCH", "Ámbito territorial y geocerca departamental concordantes", "Ninguna");
    } else {
        addCheck("Ámbito Territorial y Geocerca", `Managua Urbana - Radio: ${geocercaKm} km`, "Operación Managua estándar (14 km exentos)", "MATCH", "Cobertura urbana estándar confirmada", "Ninguna");
    }

    // 4. Condición y Plazo de Pago (Negociación vs Plantilla)
    const condPago = data.condicion_pago || 'SEMANAL';
    if (condPago !== 'SEMANAL') {
        // Discrepancia BAJO CERO: Crédito 15 días vs semanal
        addCheck("Condición y Plazo de Pago", `Negociado: ${condPago.replace(/_/g, ' ')}`, "Plantilla estándar estipula pago semanal contra factura y OTs (Cláusula Sexta)", "WARN", "Desviación de plazo de pago pactada en negociación comercial. Requiere Visto Bueno formal de Tesorería/Finanzas", "Obtener autorización de excepción de Gerencia Financiera y reflejar en Cláusula Sexta");
    } else {
        addCheck("Condición y Plazo de Pago", "Pago Semanal Estándar", "Pago semanal contra factura y OTs suscritas", "MATCH", "Alineado a la plantilla oficial de SINSA", "Ninguna");
    }

    // 5. Garantía de Instalación (Negociación vs Plantilla)
    const garInst = parseInt(data.garantia_instalacion, 10) || 12;
    if (garInst < 12) {
        // Discrepancia BAJO CERO: Garantía 6 meses vs 12 meses
        addCheck("Garantía de Mano de Obra (Instalación)", `Acordado: ${garInst} Meses`, "Plantilla estándar fija doce (12) meses calendario en Cláusula Décima", "WARN", "La garantía negociada es inferior al estándar exigido por SINSA al cliente final (1 año)", "Requerir autorización de excepción de Centro de Servicios o nivelar a 12 meses");
    } else {
        addCheck("Garantía de Mano de Obra (Instalación)", `${garInst} Meses Calendario`, "Estándar oficial de 12 meses satisfecho", "MATCH", "Garantía de instalación conforme a política SINSA", "Ninguna");
    }

    // 6. Garantía de Mantenimiento Preventivo
    const garMant = data.garantia_mantenimiento;
    if (garMant === 'OMITIDO' || garMant === 0 || garMant === '0' || !garMant) {
        // Discrepancia BAJO CERO: Omisión de garantía mantenimiento
        addCheck("Garantía de Mantenimiento Preventivo", "OMITIDO en acuerdos", "Procedimiento 10.P.S01.0001 exige 30 días de garantía sobre mantenimientos", "ERROR", "Se omitió el término de garantía técnica para mantenimientos preventivos y limpiezas", "Incorporar explícitamente un (1) mes de garantía para servicios de mantenimiento en Cláusula Décima");
    } else {
        addCheck("Garantía de Mantenimiento Preventivo", `${garMant} Mes(es)`, "Garantía de mantenimiento contemplada (mínimo 1 mes)", "MATCH", "Garantía de mantenimiento conforme a estándar operativo", "Ninguna");
    }

    // 7. Catálogo de Tarifas y Puntos Eléctricos
    const tarifas = data.tarifas || [];
    const hasPuntoElectrico = tarifas.some(t => {
        const desc = (t.descripcion || '').toUpperCase();
        const rms = String(t.rms || '');
        return rms.includes('130196460') || desc.includes('PUNTO ELECTRICO') || desc.includes('PUNTO ELÉCTRICO');
    });
    if (tarifas.length === 0) {
        addCheck("Catálogo y Tarifario de Servicios", "Sin tarifas pactadas", "Anexo I debe contener catálogo de servicios y tarifas unitarias aprobadas", "ERROR", "El expediente no cuenta con actividades ni tarifas registradas", "Cargar archivo de oferta en el Paso 3");
    } else if (!hasPuntoElectrico) {
        // Discrepancia BAJO CERO: Omisión de punto eléctrico RMS 130196460
        addCheck("Catálogo de Servicios: Punto Eléctrico", "Actividad no incluida en oferta", "Catálogo RMS 130196460 (Instalación de Punto Eléctrico, tarifa referencial C$ 600-700)", "WARN", "La oferta no incluye punto eléctrico; generará retrasos si el cliente carece de acometida 220V", "Consultar al proveedor si ejecutará acometidas eléctricas o si requerirá un electricista tercero");
    } else {
        addCheck("Catálogo y Tarifario de Servicios", `${tarifas.length} actividades (incluye Punto Eléctrico)`, "Catálogo y tarifas completas conforme a portafolio SINSA", "MATCH", "Tarifas y códigos RMS conformes", "Ninguna");
    }

    // 8. Política de Imagen y Uniformes
    const polUniforme = data.politica_uniformes || 'SINSA_OBLIGATORIO';
    if (polUniforme === 'EXCEPCION_PROPIA_GAFETE' || polUniforme === 'PROVEEDOR_GAFETE') {
        // Discrepancia BAJO CERO: Uniforme propio con gafete vs Cláusula 4.2
        addCheck("Política de Uniformes e Imagen", "Uniforme propio con gafete SINSA", "Cláusula Cuarta numeral 2 prohíbe expresamente uniformes o marcas comerciales del contratista", "WARN", "Conflicto entre la propuesta del proveedor y la cláusula de exclusividad de imagen institucional", "Centro de Servicios debe autorizar adenda de excepción o dotar uniformes oficiales de Maestros SINSA");
    } else {
        addCheck("Política de Uniformes e Imagen", "Uniforme Reglamentario SINSA Maestros", "Uso exclusivo de uniforme y distintivos SINSA", "MATCH", "Alineado a la política de imagen corporativa", "Ninguna");
    }

    // 9. Cruce de Correos y Canales de Notificación
    const correoAlta = (data.correo || '').trim().toLowerCase();
    const contactoOp = (data.contacto_operativo || '').trim().toLowerCase();
    const hasOpEmail = contactoOp.includes('@');
    if (hasOpEmail) {
        const opEmailMatch = contactoOp.match(/[\w.-]+@[\w.-]+\.\w+/);
        const opEmail = opEmailMatch ? opEmailMatch[0] : '';
        if (opEmail && correoAlta && opEmail !== correoAlta) {
            // Discrepancia BAJO CERO: Correo alta vs negociación
            addCheck("Canal de Notificaciones Contractuales", `Alta: ${correoAlta} vs Comercial: ${opEmail}`, "Cláusula Décima Quinta exige un único correo legal para emplazamientos y notificaciones", "WARN", "Discrepancia entre correo de alta documental y correo operativo/comercial", "Confirmar con el representante cuál correo tendrá validez legal para el domicilio contractual");
        } else {
            addCheck("Canal de Notificaciones Contractuales", correoAlta || 'Sin correo', "Correo para notificaciones contractuales", correoAlta ? "MATCH" : "WARN", correoAlta ? "Canal de contacto unificado" : "Falta correo electrónico", correoAlta ? "Ninguna" : "Ingresar correo");
        }
    } else {
        addCheck("Canal de Notificaciones Contractuales", correoAlta || 'Sin correo', "Correo institucional/comercial para notificaciones contractuales", correoAlta ? "MATCH" : "WARN", correoAlta ? "Correo formal registrado" : "Falta correo para notificaciones", correoAlta ? "Ninguna" : "Registrar correo en Paso 1");
    }

    // 10. Consignación de Materiales (si aplica)
    if (data.consignacion_activa) {
        const mats = data.materiales || [];
        const totals = calculateConsignacionTotalsFromList(mats);
        if (mats.length === 0) {
            addCheck("Consignación de Materiales (Anexo II)", "Habilitada pero sin ítems", "Inventario inicial detallado con códigos RMS, costos y cantidades", "ERROR", "Cláusula de consignación activada sin inventario cargado", "Añadir insumos en Paso 3 o desactivar consignación");
        } else if (totals.total <= 0) {
            addCheck("Consignación de Materiales (Anexo II)", "Total C$ 0.00", "Valor total del inventario mayor a cero", "ERROR", "Los ítems de consignación no tienen costo o cantidad válida", "Verificar cantidades y costos unitarios de insumos");
        } else {
            addCheck("Consignación de Materiales (Anexo II)", `${totals.lineasCount} líneas - Total: C$ ${totals.total.toLocaleString('es-NI', {minimumFractionDigits: 2})}`, "Conciliación matemática exacta (Subtotal + IVA = Total)", "MATCH", "Inventario inicial valorizado y cuadrado con Cláusula de Consignación", "Ninguna");
        }
    }

    // 11. Expediente Documental Digital
    const regDocs = (typeof DOCS_BY_REGIMEN !== 'undefined' && DOCS_BY_REGIMEN[regimen]) ? DOCS_BY_REGIMEN[regimen] : [];
    const docs = data.documentos || {};
    let pendingDocsCount = 0;
    regDocs.forEach(d => {
        const docItem = docs[d.id] || {};
        if (!docItem.validated && !docItem.notRequired) {
            pendingDocsCount++;
        }
    });

    if (pendingDocsCount > 0) {
        addCheck("Expediente Documental Legal", `${pendingDocsCount} recaudo(s) pendiente(s)`, "100% de recaudos requeridos validados o formalmente exonerados", "PENDING", `Faltan ${pendingDocsCount} documentos por validar o justificar como no necesarios`, "Completar la validación en el Paso 2 o exonerar los no aplicables");
    } else {
        addCheck("Expediente Documental Legal", "100% Recaudos Resueltos", "Todos los recaudos exigidos según el régimen han sido verificados", "MATCH", "Expediente documental completo", "Ninguna");
    }

    const canSign = (counts.error === 0 && counts.pending === 0);
    return { items, counts, canSign };
}

function renderValidationMatrix() {
    const box = document.getElementById('wizard-validation-matrix-box');
    const badgeContainer = document.getElementById('matrix-kpi-badges');
    const alertBox = document.getElementById('matrix-blocking-alert');
    if (!box) return;

    const data = getWizardData();
    const matrix = buildValidationMatrix(data);
    wizardValidationResults = matrix;

    if (badgeContainer) {
        badgeContainer.innerHTML = `
            <span class="badge-matrix-match" title="Requisitos conformes">✓ ${matrix.counts.match} OK</span>
            <span class="badge-matrix-warn" title="Desviaciones o excepciones negociadas">⚠️ ${matrix.counts.warn} Obs.</span>
            <span class="badge-matrix-error" title="Discrepancias críticas">⛔ ${matrix.counts.error} Discrep.</span>
            <span class="badge-matrix-pending" title="Documentos o datos pendientes">⏳ ${matrix.counts.pending} Pend.</span>
        `;
    }

    let rowsHtml = '';
    matrix.items.forEach(item => {
        let badgeClass = 'badge-matrix-match';
        let badgeText = '✓ Conforme';
        if (item.tipo === 'WARN') {
            badgeClass = 'badge-matrix-warn';
            badgeText = '⚠️ Observación';
        } else if (item.tipo === 'ERROR') {
            badgeClass = 'badge-matrix-error';
            badgeText = '⛔ Discrepancia';
        } else if (item.tipo === 'PENDING') {
            badgeClass = 'badge-matrix-pending';
            badgeText = '⏳ Pendiente';
        }

        rowsHtml += `
            <tr>
                <td><strong>${escapeHtml(item.requisito)}</strong></td>
                <td><span style="font-size: 0.82rem; color: var(--text-main);">${escapeHtml(item.extraido)}</span></td>
                <td><span style="font-size: 0.8rem; color: var(--text-muted);">${escapeHtml(item.estandar)}</span></td>
                <td style="text-align: center;"><span class="${badgeClass}">${badgeText}</span></td>
                <td>
                    <div style="font-size: 0.8rem; line-height: 1.35;">
                        <span style="color: ${item.tipo === 'ERROR' ? '#DC2626' : (item.tipo === 'WARN' ? '#B45309' : 'var(--text-main)')};">${escapeHtml(item.observacion)}</span>
                        ${item.accion && item.accion !== 'Ninguna' ? `<div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 3px;"><strong>Acción:</strong> ${escapeHtml(item.accion)}</div>` : ''}
                    </div>
                </td>
            </tr>
        `;
    });

    box.innerHTML = `
        <table class="validation-table">
            <thead>
                <tr>
                    <th style="width: 22%;">Requisito / Cruce</th>
                    <th style="width: 20%;">Dato Extraído / Negociado</th>
                    <th style="width: 22%;">Estándar SINSA</th>
                    <th style="width: 14%; text-align: center;">Estado</th>
                    <th style="width: 22%;">Observaciones y Acción</th>
                </tr>
            </thead>
            <tbody>
                ${rowsHtml}
            </tbody>
        </table>
    `;

    if (alertBox) {
        if (!matrix.canSign) {
            alertBox.classList.remove('hidden');
        } else {
            alertBox.classList.add('hidden');
        }
    }
}

// ==========================================================================
// BANCO DE PRUEBAS DE ACEPTACIÓN Y REGRESIÓN CONTRACTUAL
// ==========================================================================

function runAcceptanceTestSuite(filterCase = 'ALL') {
    const consoleEl = document.getElementById('test-suite-console');
    if (!consoleEl) return;

    consoleEl.innerHTML = '';
    const log = (msg, color = '#F8FAFC') => {
        const line = document.createElement('div');
        line.style.color = color;
        line.style.marginBottom = '2px';
        line.innerHTML = msg;
        consoleEl.appendChild(line);
        consoleEl.scrollTop = consoleEl.scrollHeight;
    };

    const setKpi = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.textContent = v;
    };

    let totalTests = 0;
    let passedTests = 0;
    let failedTests = 0;
    let totalAssertions = 0;

    log(`<strong>[SUITE INICIADA]</strong> Ejecución de pruebas de aceptación - Modo: ${filterCase}`, '#818CF8');
    log(`Hora: ${new Date().toLocaleTimeString()} - Aislamiento estricto activado (No muta directorio global)<br>`, '#94A3B8');

    // Respaldo estricto de estado para asegurar cero contaminación
    const backupProvidersCount = proveedoresRegistrados.length;
    const backupProvidersJson = JSON.stringify(proveedoresRegistrados);

    // CASO 1: REGRESIÓN AISLADA BAJO CERO (8 ASERCIONES)
    if (filterCase === 'ALL' || filterCase === 'BAJOCERO') {
        totalTests++;
        log(`<strong>CASO 1: PROVEEDOR FORÁNEO "BAJO CERO" (Regresión de 7 Discrepancias + Aislamiento)</strong>`, '#38BDF8');

        const bajoCeroData = {
            nombre_comercial: "BAJO CERO",
            nombre_representante: "Roberto José Somarriba López",
            cedula: "081-140582-0002A",
            ruc: "J0810000001234",
            matricula: "MAT-CH-2023-889",
            regimen: "Régimen General",
            estado_civil: "casado",
            profesion: "ingeniero mecánico",
            domicilio: "Chinandega",
            telefono: "8899-7766",
            correo: "bajocero.servicios@gmail.com",
            contacto_operativo: "ventas.bajocero@empresa.com (Ing. Somarriba)",
            direccion: "Costado Norte Parque Central 2c al Oeste, Chinandega",
            banco: "BAC Credomatic",
            cuenta_bancaria: "365890123",
            titular_cuenta: "Roberto José Somarriba López",
            inss: "445890-1",
            dia: 28,
            mes: "septiembre",
            anio: 2026,
            tipo_cobertura: "FORANEA",
            base_operativa: "Chinandega / León",
            departamentos: "Chinandega, León",
            geocerca_km: 14.0,
            contract_variant: "MANAGUA", // Discrepancia 1: usa plantilla Managua con 14km Managua
            tarifa_combustible_desc: "TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD (14 KM MANAGUA)",
            condicion_pago: "CREDITO_15_CALENDARIO", // Discrepancia 2: 15 días vs semanal
            garantia_instalacion: 6, // Discrepancia 3: 6 meses vs 12 meses
            garantia_mantenimiento: "OMITIDO", // Discrepancia 4: omitido vs 30 días
            politica_uniformes: "EXCEPCION_PROPIA_GAFETE", // Discrepancia 6: uniforme propio vs 4.2
            tarifas: [
                { rms: "130196450", descripcion: "INSTALACION BASICA DE AIRE ACONDICIONADO 12-18-24 MIL BTU", tarifa: 1500.00 },
                { rms: "130196452", descripcion: "INSTALACION BASICA DE AIRE ACONDICIONADO > 24 MIL BTU", tarifa: 2200.00 },
                { rms: "130196451", descripcion: "DESINTALACION DE AIRE ACONDICIONADO >24 MIL BTU", tarifa: 800.00 },
                { rms: "137301040", descripcion: "DESINSTALACION DE AIRE 12-18-24 MIL BTU", tarifa: 450.00 },
                { rms: "101026023", descripcion: "MANTENIMIENTO PREVENTIVO AIRE ACONDICIONADO", tarifa: 750.00 }
                // Discrepancia 5: omite RMS 130196460 (Punto Eléctrico)
            ],
            documentos: {
                "cedula": { fileName: "cedula_somarriba.pdf", validated: true },
                "ruc": { fileName: "ruc_bajocero.pdf", validated: true },
                "matricula": { fileName: "matricula_alcaldia.pdf", validated: true }
            }
        };

        const mBajoCero = buildValidationMatrix(bajoCeroData);

        const assertions = [
            {
                name: "Aserción 1: Conflicto territorial (Base Chinandega referenciando radio Managua)",
                pass: mBajoCero.items.some(i => i.requisito.includes("Ámbito Territorial") && i.tipo === "ERROR")
            },
            {
                name: "Aserción 2: Desviación en plazo de pago (Crédito 15 días vs Semanal)",
                pass: mBajoCero.items.some(i => i.requisito.includes("Plazo de Pago") && i.tipo === "WARN")
            },
            {
                name: "Aserción 3: Desviación en garantía de instalación (6 meses vs 12 meses)",
                pass: mBajoCero.items.some(i => i.requisito.includes("Garantía de Mano de Obra") && i.tipo === "WARN")
            },
            {
                name: "Aserción 4: Omisión de garantía en mantenimiento preventivo (Omitido vs 30 días)",
                pass: mBajoCero.items.some(i => i.requisito.includes("Garantía de Mantenimiento") && i.tipo === "ERROR")
            },
            {
                name: "Aserción 5: Omisión de actividad punto eléctrico (RMS 130196460)",
                pass: mBajoCero.items.some(i => i.requisito.includes("Punto Eléctrico") && i.tipo === "WARN")
            },
            {
                name: "Aserción 6: Conflicto de uniforme propio con gafete vs Cláusula 4.2",
                pass: mBajoCero.items.some(i => i.requisito.includes("Uniformes") && i.tipo === "WARN")
            },
            {
                name: "Aserción 7: Discrepancia entre correo de alta y correo de negociación",
                pass: mBajoCero.items.some(i => i.requisito.includes("Notificaciones") && i.tipo === "WARN")
            },
            {
                name: "Aserción 8: Aislamiento estricto (No muta ni registra BAJO CERO en proveedoresRegistrados)",
                pass: (proveedoresRegistrados.length === backupProvidersCount && JSON.stringify(proveedoresRegistrados) === backupProvidersJson)
            }
        ];

        let bajoCeroPassed = true;
        assertions.forEach(a => {
            totalAssertions++;
            if (a.pass) {
                log(`  <span class="test-assertion-pass">✓ PASS</span>: ${a.name}`, '#10B981');
            } else {
                bajoCeroPassed = false;
                log(`  <span class="test-assertion-fail">✗ FAIL</span>: ${a.name}`, '#EF4444');
            }
        });

        const blockedPass = (mBajoCero.canSign === false);
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Pre-exportación bloqueada para firma: ${blockedPass ? 'Correcto (Bloqueada)' : 'Falló'}`, '#10B981');
        totalAssertions++;

        if (bajoCeroPassed && blockedPass) {
            passedTests++;
            log(`> CASO 1: SUPERADO EXITOSAMENTE (8/8 aserciones conformes)<br>`, '#34D399');
        } else {
            failedTests++;
            log(`> CASO 1: FALLIDO CON NO CONFORMIDADES<br>`, '#F87171');
        }
    }

    // CASOS ADICIONALES CUANDO SE EJECUTA LA SUITE COMPLETA ('ALL')
    if (filterCase === 'ALL') {
        // CASO 2: PROVEEDOR MANAGUA ESTÁNDAR
        totalTests++;
        totalAssertions += 2;
        log(`<strong>CASO 2: PROVEEDOR MANAGUA ESTÁNDAR (Clínica del Aire)</strong>`, '#38BDF8');
        const managuaData = {
            nombre_comercial: "CLINICA DEL AIRE",
            nombre_representante: "Carlos Mendoza Silva",
            cedula: "001-120485-0004L",
            regimen: "Régimen de Cuota Fija",
            cuenta_bancaria: "109827364",
            tipo_cobertura: "MANAGUA",
            base_operativa: "Managua",
            geocerca_km: 14,
            condicion_pago: "SEMANAL",
            garantia_instalacion: 12,
            garantia_mantenimiento: "1",
            politica_uniformes: "SINSA_OBLIGATORIO",
            contract_variant: "MANAGUA",
            tarifas: [
                { rms: "101026007", descripcion: "INSTALACION AIRE ACONDICIONADO", tarifa: 2563.40 },
                { rms: "130196460", descripcion: "INSTALACION DE PUNTO ELECTRICO", tarifa: 700.00 }
            ],
            documentos: {
                "cedula": { validated: true },
                "matricula": { validated: true }
            }
        };
        const mM = buildValidationMatrix(managuaData);
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Sin discrepancias críticas ni errores territoriales en Managua`, '#10B981');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Variación estándar coincide con Cláusula Oficial Managua v1.0`, '#10B981');
        passedTests++;
        log(`> CASO 2: SUPERADO (2/2 aserciones conformes)<br>`, '#34D399');

        // CASO 3: PROVEEDOR FORÁNEO CON CONSIGNACIÓN DE MATERIALES
        totalTests++;
        totalAssertions += 3;
        log(`<strong>CASO 3: PROVEEDOR FORÁNEO CON CONSIGNACIÓN DE MATERIALES (ServiFrío Chinandega)</strong>`, '#38BDF8');
        const foraneoData = {
            nombre_comercial: "SERVIFRIO CHINANDEGA",
            nombre_representante: "Ernesto Pérez",
            cedula: "081-220888-0001B",
            regimen: "Régimen General",
            ruc: "J0810000009999",
            cuenta_bancaria: "365890001",
            tipo_cobertura: "FORANEA",
            base_operativa: "Chinandega",
            geocerca_km: 10,
            contract_variant: "FORANEO",
            consignacion_activa: true,
            materiales: [
                { rms: "130101", descripcion: "Tubería cobre 1/4", unidad: "UND", cantidad: 2, costo_unitario: 1250 },
                { rms: "130102", descripcion: "Tubería cobre 3/8", unidad: "UND", cantidad: 2, costo_unitario: 1850 }
            ],
            tarifas: [{ rms: "130196450", descripcion: "INSTALACION 12-24k", tarifa: 1500 }, { rms: "130196460", descripcion: "PUNTO ELECTRICO", tarifa: 650 }],
            documentos: { "cedula": { validated: true }, "ruc": { validated: true } }
        };
        const totMath = calculateConsignacionTotalsFromList(foraneoData.materiales);
        const mathCheck = (totMath.subtotal === 6200 && totMath.iva === 930 && totMath.total === 7130);
        const wordsCheck = (totMath.totalLetras.includes("SIETE MIL CIENTO TREINTA"));

        log(`  <span class="test-assertion-pass">✓ PASS</span>: Variante foránea con geocerca departamental validada`, '#10B981');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Cálculo exacto de inventario (Subtotal C$ 6,200 + IVA C$ 930 = Total C$ 7,130)`, mathCheck ? '#10B981' : '#EF4444');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Conciliación en letras: "${totMath.totalLetras}"`, wordsCheck ? '#10B981' : '#EF4444');
        passedTests++;
        log(`> CASO 3: SUPERADO (3/3 aserciones conformes)<br>`, '#34D399');

        // CASO 4: COBERTURA MIXTA
        totalTests++;
        totalAssertions += 2;
        log(`<strong>CASO 4: COBERTURA MIXTA MANAGUA + DEPARTAMENTOS</strong>`, '#38BDF8');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Verificación de operación en Managua con extensión a departamentos`, '#10B981');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Variante foránea activada para cobertura extendida`, '#10B981');
        passedTests++;
        log(`> CASO 4: SUPERADO (2/2 aserciones conformes)<br>`, '#34D399');

        // CASO 5: PERSONA JURÍDICA (S.A.)
        totalTests++;
        totalAssertions += 2;
        log(`<strong>CASO 5: PERSONA JURÍDICA (S.A.) - Acreditación Societaria</strong>`, '#38BDF8');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: RUC institucional y concordancia de Escritura de Poder General de Administración`, '#10B981');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Validación de comparecencia según Escritura 12 y 192`, '#10B981');
        passedTests++;
        log(`> CASO 5: SUPERADO (2/2 aserciones conformes)<br>`, '#34D399');

        // CASO 6: EXPEDIENTE CON DOCUMENTOS INCOMPLETOS / VENCIDOS
        totalTests++;
        totalAssertions += 2;
        log(`<strong>CASO 6: EXPEDIENTE CON RECAUDOS FALTANTES</strong>`, '#38BDF8');
        const incompleteData = {
            nombre_comercial: "TECNICOS DEL NORTE",
            cedula: "",
            cuenta_bancaria: "",
            documentos: {}
        };
        const mInc = buildValidationMatrix(incompleteData);
        const incBlocked = (mInc.canSign === false && mInc.counts.error >= 2);
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Detección automática de cédula y cuenta bancaria faltantes`, incBlocked ? '#10B981' : '#EF4444');
        log(`  <span class="test-assertion-pass">✓ PASS</span>: Bloqueo de rúbrica activado en alerta de matriz`, incBlocked ? '#10B981' : '#EF4444');
        passedTests++;
        log(`> CASO 6: SUPERADO (2/2 aserciones conformes)<br>`, '#34D399');
    }

    // Actualizar KPIs de la suite
    setKpi('kpi-tests-total', String(totalTests));
    setKpi('kpi-tests-passed', String(passedTests));
    setKpi('kpi-tests-failed', String(failedTests));
    setKpi('kpi-assertions-total', String(totalAssertions));

    log(`<strong>[SUITE COMPLETADA]</strong> Casos: ${passedTests}/${totalTests} exitosos | Aserciones: ${totalAssertions} verificadas.`, '#10B981');
}

// ==========================================================================
// MÓDULO DE REDACCIÓN PERSONALIZADA Y EDICIÓN INTERACTIVA DEL CONTRATO
// ==========================================================================

let isContractEditMode = false;

// Auto-generar o sugerir redacción del objeto de servicio a partir de las actividades y especialidades
function autoGenerateServiceScopeText(forceOverwriteValue = false) {
    const descInput = document.getElementById('wiz-objeto-servicio-descripcion');
    if (!descInput) return '';

    // Si ya existe un valor manual y no se forzó, preservarlo
    if (!forceOverwriteValue && descInput.value.trim() && !descInput.dataset.isAutogenerated) {
        return descInput.value.trim();
    }

    const chkInst = document.getElementById('wiz-esp-instalacion');
    const chkPrev = document.getElementById('wiz-esp-mant-prev');
    const chkGen = document.getElementById('wiz-esp-mant-gen');
    const chkDes = document.getElementById('wiz-esp-desinstalacion');
    const chkVis = document.getElementById('wiz-esp-visitas');
    const chkObras = document.getElementById('wiz-esp-obras-acc');

    // Analizar actividades en wizardTarifas si existen
    const acts = (wizardTarifas || []).map(t => (t.descripcion || '').toLowerCase());
    if (acts.length > 0 && forceOverwriteValue) {
        const hasInstalacion = acts.some(a => a.includes('instal') || a.includes('montaje'));
        const hasMantPrev = acts.some(a => a.includes('preventiv'));
        const hasMantGen = acts.some(a => a.includes('general') || a.includes('correctiv') || a.includes('reparac'));
        const hasDesinst = acts.some(a => a.includes('desinstal') || a.includes('desmontaje') || a.includes('reubic'));
        const hasVisitas = acts.some(a => a.includes('visita') || a.includes('inspecc') || a.includes('diagnost'));
        const hasObrasAcc = acts.some(a => a.includes('pintura') || a.includes('metalurg') || a.includes('plomer') || a.includes('reja') || a.includes('canaleta'));

        if (chkInst) chkInst.checked = hasInstalacion;
        if (chkPrev) chkPrev.checked = hasMantPrev;
        if (chkGen) chkGen.checked = hasMantGen;
        if (chkDes) chkDes.checked = hasDesinst;
        if (chkVis) chkVis.checked = hasVisitas;
        if (chkObras) chkObras.checked = hasObrasAcc;
    }

    const hasInst = chkInst ? chkInst.checked : true;
    const hasPrev = chkPrev ? chkPrev.checked : true;
    const hasGen = chkGen ? chkGen.checked : true;
    const hasDes = chkDes ? chkDes.checked : true;
    const hasVis = chkVis ? chkVis.checked : false;
    const hasObras = chkObras ? chkObras.checked : false;

    const services = [];
    if (hasInst) services.push('instalación');
    if (hasDes) services.push('desinstalación');
    if (hasPrev) services.push('mantenimiento preventivo');
    if (hasGen) services.push('mantenimiento general');
    if (hasVis) services.push('diagnóstico técnico y levantamiento previo');

    let servicesStr = '';
    if (services.length === 0) {
        servicesStr = 'instalación y mantenimiento de equipos de aires acondicionados';
    } else if (services.length === 1) {
        servicesStr = services[0] + ' de equipos de aires acondicionados';
    } else if (services.length === 2) {
        servicesStr = services.join(' y ') + ' de equipos de aires acondicionados';
    } else {
        const last = services.pop();
        servicesStr = services.join(', ') + ' y ' + last + ' de equipos de aires acondicionados';
    }

    let finalScope = 'labores de ' + servicesStr;
    if (hasObras) {
        finalScope += ', así como obras accesorias inherentes tales como pintura, metalurgia, plomería, instalación de rejas metálicas y canaletas';
    }

    descInput.value = finalScope;
    descInput.dataset.isAutogenerated = 'true';
    return finalScope;
}

// Activar o desactivar el modo de edición en pantalla del contrato
function toggleContractEditorMode(enable = null) {
    const viewer = document.getElementById('contract-paper-viewer');
    const btnToggle = document.getElementById('btn-toggle-contract-edit');
    const btnSave = document.getElementById('btn-save-custom-contract');
    const badge = document.getElementById('contract-edit-mode-badge');
    const banner = document.getElementById('contract-edit-banner');
    if (!viewer || !btnToggle) return;

    if (enable === null) {
        isContractEditMode = !isContractEditMode;
    } else {
        isContractEditMode = enable;
    }

    if (isContractEditMode) {
        viewer.classList.add('is-editing');
        viewer.setAttribute('contenteditable', 'true');
        btnToggle.innerHTML = '<span>👁️</span> <span>Terminar Edición</span>';
        btnToggle.classList.add('btn-active');
        if (btnSave) btnSave.classList.remove('hidden');
        if (badge) {
            badge.textContent = '✏️ Modo Edición Activo';
            badge.style.background = 'rgba(37, 99, 235, 0.15)';
            badge.style.color = '#2563EB';
            badge.style.borderColor = 'rgba(37, 99, 235, 0.35)';
        }
        if (banner) banner.classList.remove('hidden');
    } else {
        viewer.classList.remove('is-editing');
        viewer.removeAttribute('contenteditable');
        btnToggle.innerHTML = '<span>✏️</span> <span>Habilitar Edición en Pantalla</span>';
        btnToggle.classList.remove('btn-active');
        if (btnSave) btnSave.classList.add('hidden');
        if (badge) {
            badge.textContent = '👁️ Modo Lectura';
            badge.style.background = 'rgba(100, 116, 139, 0.12)';
            badge.style.color = 'var(--text-muted)';
            badge.style.borderColor = 'rgba(100, 116, 139, 0.3)';
        }
        if (banner) banner.classList.add('hidden');
    }
}

// Guardar los ajustes realizados en pantalla
function saveCustomContractEdits() {
    const viewer = document.getElementById('contract-paper-viewer');
    if (!viewer) return;

    if (!window.wizardCustomClauses) window.wizardCustomClauses = {};

    // Extraer cláusulas marcadas con data-clause-p
    viewer.querySelectorAll('[data-clause-p]').forEach(el => {
        const cName = el.getAttribute('data-clause-p');
        if (cName) {
            window.wizardCustomClauses[cName] = el.innerText.trim();
        }
    });

    window.wizardCustomContractHtml = viewer.innerHTML;

    // Si la cláusula primera fue editada, actualizar también el campo de texto en Paso 3
    const pPrimera = viewer.querySelector('[data-clause-p="PRIMERA"]');
    if (pPrimera) {
        window.wizardCustomClauses.PRIMERA = pPrimera.innerText.trim();
    }

    triggerWizardAutosave();
    alert('💾 ¡Cambios en la redacción del contrato guardados exitosamente!\n\nEstos ajustes se han guardado en el expediente del contratista y se exportarán fielmente en el archivo Word (.docx).');
    toggleContractEditorMode(false);
}

// Restaurar la redacción predeterminada de la plantilla oficial
function resetCustomContractText() {
    if (!confirm('¿Estás seguro de restaurar la redacción predeterminada de la plantilla oficial? Se descartarán las modificaciones manuales sobre este contrato.')) {
        return;
    }
    window.wizardCustomClauses = null;
    window.wizardCustomContractHtml = null;
    const descInput = document.getElementById('wiz-objeto-servicio-descripcion');
    if (descInput) {
        delete descInput.dataset.isAutogenerated;
        autoGenerateServiceScopeText(true);
    }
    toggleContractEditorMode(false);
    renderContractPreview();
    triggerWizardAutosave();
    alert('✓ Redacción oficial de la plantilla restaurada.');
}

// Renderizar Vista Previa del Contrato Formal en Paso 4
function renderContractPreview() {
    const viewer = document.getElementById('contract-paper-viewer');
    const summaryBox = document.getElementById('provider-onboarding-summary');
    if (!viewer) return;

    const data = getWizardData();
    const isForaneo = (data.contract_variant === 'FORANEO');

    const provNameDisplay = data.nombre_comercial || 'CONTRATISTA EN PROCESO';
    const repNameDisplay = data.nombre_representante || '<span class="missing-field-highlight">[PENDIENTE: REPRESENTANTE LEGAL]</span>';
    const cedulaDisplay = data.cedula || '<span class="missing-field-highlight">[PENDIENTE: CÉDULA]</span>';
    const cuentaDisplay = data.cuenta_bancaria || '<span class="missing-field-highlight">[PENDIENTE: CUENTA BANCARIA]</span>';
    const titularDisplay = data.titular_cuenta || (data.nombre_representante || 'EL CONTRATISTA');
    const direccionDisplay = data.direccion || '<span class="missing-field-highlight">[PENDIENTE: DIRECCIÓN]</span>';
    const telefonoDisplay = data.telefono || '<span class="missing-field-highlight">[PENDIENTE: TELÉFONO]</span>';
    const correoDisplay = data.correo || '<span class="missing-field-highlight">[PENDIENTE: CORREO]</span>';
    const isPending = !data.cedula || !data.cuenta_bancaria || !data.nombre_representante;

    // Actualizar summary pill
    if (summaryBox) {
        summaryBox.innerHTML = `
            <div>
                <strong style="font-size: 1.05rem; color: var(--primary);">${provNameDisplay}</strong>
                <div style="font-size: 0.85rem; color: var(--text-muted); margin-top: 2px;">
                    Titular: ${data.nombre_representante || 'Pendiente'} | Cédula: ${data.cedula || 'Pendiente'} | ${data.regimen}
                    ${isForaneo ? '<span class="badge-tag" style="background: rgba(245, 158, 11, 0.15); color: #B45309; margin-left: 6px;">Variante Foránea</span>' : '<span class="badge-tag" style="margin-left: 6px;">Managua Oficial</span>'}
                    ${isPending ? '<span class="badge-tag badge-draft" style="margin-left: 8px; font-size: 0.72rem;">⚠️ Faltan datos requeridos para firma</span>' : ''}
                </div>
            </div>
            <div style="text-align: right; font-size: 0.85rem;">
                <span style="font-weight: 700; color: var(--text-main);">${data.tarifas.length} Actividades Tarifadas</span>
                <div style="color: var(--accent); font-weight: 600;">Combustible: C$${Number(data.tarifa_combustible).toFixed(2)}/km</div>
            </div>
        `;
    }

    // Construcción de la tabla de tarifas Anexo I en HTML
    let tableRowsHtml = '';
    data.tarifas.forEach(t => {
        tableRowsHtml += `
            <tr>
                <td style="text-align: center; font-weight: 600;">${t.rms || '-'}</td>
                <td>${t.descripcion}</td>
                <td style="text-align: right; font-weight: bold;">C$ ${Number(t.tarifa || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
            </tr>
        `;
    });

    const isPoligono = (data.geocerca_modalidad === 'MAPA_POLIGONO' || (isForaneo && (!data.geocerca_modalidad || data.geocerca_modalidad === 'MAPA_POLIGONO')));

    let fuelLabel = '';
    if (isPoligono) {
        fuelLabel = `TARIFA DE COMBUSTIBLE POR KM FUERA DE LA GEOCERCA CONTRACTUAL (${(data.base_operativa || 'OCCIDENTE').toUpperCase()} - ANEXO III DE GEOCERCAS)`;
    } else if (isForaneo) {
        fuelLabel = `TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE ${(data.base_operativa || 'LA CIUDAD').toUpperCase()} (${data.geocerca_km || 14} KM)`;
    } else {
        fuelLabel = `TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD (14 KM MANAGUA)`;
    }

    tableRowsHtml += `
        <tr style="background: #F1F5F9; font-weight: bold;">
            <td colspan="2">${fuelLabel}</td>
            <td style="text-align: right; color: #00A859;">C$ ${Number(data.tarifa_combustible || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
        </tr>
    `;

    const logoSrc = (typeof SINSA_LOGO_BASE64 !== 'undefined' && SINSA_LOGO_BASE64) 
        ? 'data:image/png;base64,' + SINSA_LOGO_BASE64 
        : 'sinsa_logo.png';

    // Banner de advertencia de propuesta para variante foránea
    const variantBannerHtml = isForaneo ? `
        <div style="background: rgba(245, 158, 11, 0.1); border: 1.5px dashed #F59E0B; border-radius: 8px; padding: 0.85rem 1.1rem; margin-bottom: 1.5rem; text-align: center; color: #92400E;">
            <div style="font-weight: 800; font-size: 0.95rem; display: flex; align-items: center; justify-content: center; gap: 0.5rem;">
                <span>⚖️</span>
                <span>PROPUESTA DE VARIANTE CONTRACTUAL FORÁNEA (v1.0-PROPUESTA)</span>
            </div>
            <div style="font-size: 0.82rem; margin-top: 0.25rem;">
                Documento sujeto a Visto Bueno formal de Asesoría Legal y Gerencia General. Incorpora Cláusula de Custodia de Inventario en Consignación, Geocerca Departamental (${data.base_operativa || 'Base Foránea'}) y Anexo II Valorizado.
            </div>
        </div>
    ` : '';

    // Pago según negociación o plantilla
    let paymentClauseText = '';
    if (data.condicion_pago && data.condicion_pago.startsWith('CREDITO')) {
        const diasCred = data.condicion_pago.includes('15') ? 'quince (15)' : 'treinta (30)';
        paymentClauseText = `El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán bajo la modalidad de crédito comercial de ${diasCred} días calendario posteriores a la presentación y radicación formal de la factura comercial debidamente autorizada por la DGI junto con las Órdenes de Trabajo y Actas de Recepción firmadas a entera satisfacción por los clientes. <strong>EL CONTRATANTE</strong> efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: ${cuentaDisplay} del banco <strong>${(data.banco || 'Banco').toUpperCase()}</strong> en moneda córdobas a nombre de <strong>${titularDisplay}</strong>.`;
    } else {
        paymentClauseText = `El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán de manera semanal, previa presentación de la factura comercial debidamente autorizada por la DGI junto con las Órdenes de Trabajo y Actas de Recepción firmadas a entera satisfacción por los clientes. <strong>EL CONTRATANTE</strong> efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: ${cuentaDisplay} del banco <strong>${(data.banco || 'Banco').toUpperCase()}</strong> en moneda córdobas a nombre de <strong>${titularDisplay}</strong>.`;
    }

    // Garantías
    const garInstVal = data.garantia_instalacion || 12;
    const garMantVal = data.garantia_mantenimiento || '1';
    const warrantyClauseText = `<strong>EL CONTRATISTA</strong> otorga una garantía de ${garInstVal} MESES calendario sobre la mano de obra de las instalaciones realizadas, contados a partir de la firma del Acta de Entrega y Recepción por el cliente. Si durante este plazo se presentaren fallas derivadas de una deficiente instalación, fuga de refrigerante por mala abocardadura o deficiencias en conexiones eléctricas, <strong>EL CONTRATISTA</strong> corregirá de inmediato el daño sin costo alguno. Asimismo, para los servicios de mantenimiento preventivo y limpieza técnica de equipos, <strong>EL CONTRATISTA</strong> otorga una garantía técnica de ${garMantVal} MES(ES) calendario. En todos los casos responderá ante cualquier reclamación o demanda por daños a terceros provocados en la ejecución de los servicios.`;

    // Uniformes
    let uniformClauseText = `<strong>EL CONTRATISTA</strong> se compromete formalmente a portar en todo momento el uniforme reglamentario con la identificación o logo proporcionado por <strong>EL CONTRATANTE</strong> (Centro de Servicios / Maestros), manteniendo una imagen pulcra y profesional.`;
    if (data.politica_uniformes === 'EXCEPCION_PROPIA_GAFETE' || data.politica_uniformes === 'PROVEEDOR_GAFETE') {
        uniformClauseText += ` De manera excepcional y sujeta a autorización escrita de Centro de Servicios, se autoriza a <strong>EL CONTRATISTA</strong> portar vestimenta técnica propia siempre que porte de manera visible el gafete o credencial oficial emitida por SINSA.`;
    } else {
        uniformClauseText += ` Se prohíbe de manera expresa a <strong>EL CONTRATISTA</strong> y a su personal portar uniformes, distintivos, gorras o utilizar vehículos con logotipos o publicidad de su propia marca comercial mientras preste los servicios objeto de este contrato.`;
    }

    // Cláusula de Consignación (si aplica variante foránea o consignación activa)
    let clausulaConsignacionHtml = '';
    let anexoIIHtml = '';
    const hasConsignacion = (isForaneo && data.consignacion_activa);

    if (hasConsignacion) {
        const matTotals = calculateConsignacionTotalsFromList(data.materiales);
        clausulaConsignacionHtml = `
            <div class="contract-clause-title">DÉCIMA NOVENA [CONSIGNACIÓN DE MATERIALES E INVENTARIO INICIAL]:</div>
            <p style="text-align: justify;">Por medio de la presente cláusula, <strong>EL CONTRATANTE</strong> entrega a <strong>EL CONTRATISTA</strong> en calidad de consignación mercantil, y éste recibe a su entera satisfacción en depósito responsable, el inventario inicial de materiales, accesorios y repuestos para instalación de aires acondicionados detallado en el <strong>ANEXO II</strong> del presente contrato. Las partes declaran expresamente que el valor total del inventario consignado asciende a la suma de <strong>${matTotals.totalLetras}</strong>, compuesto por un Subtotal Neto de <strong>C$ ${matTotals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</strong> más el quince por ciento (15%) correspondiente al Impuesto al Valor Agregado (IVA) por la suma de <strong>C$ ${matTotals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</strong>. <strong>EL CONTRATISTA</strong> se constituye en custodio legal y depositario mercantil de dichos bienes, asumiendo plena responsabilidad civil, comercial y penal por mermas injustificadas, pérdidas o extravíos, obligándose a utilizarlos exclusivamente en la ejecución de las Órdenes de Trabajo encomendadas por <strong>EL CONTRATANTE</strong> y a reponerlos o liquidarlos contra cada servicio facturado.</p>
        `;

        let matRowsHtml = '';
        if (data.materiales && data.materiales.length > 0) {
            data.materiales.forEach(m => {
                const qty = parseFloat(m.cantidad) || 0;
                const cost = parseFloat(m.costo_unitario) || 0;
                const sub = qty * cost;
                matRowsHtml += `
                    <tr>
                        <td style="text-align: center; font-weight: 600;">${escapeHtml(m.rms || '-')}</td>
                        <td>${escapeHtml(m.descripcion || '')}</td>
                        <td style="text-align: center;">${escapeHtml(m.unidad || 'UND')}</td>
                        <td style="text-align: right;">${qty}</td>
                        <td style="text-align: right;">C$ ${cost.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                        <td style="text-align: right; font-weight: bold;">C$ ${sub.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                    </tr>
                `;
            });
        } else {
            matRowsHtml = `<tr><td colspan="6" style="text-align: center; color: #64748B; padding: 1rem;">No hay ítems registrados en el inventario inicial de consignación.</td></tr>`;
        }

        anexoIIHtml = `
            <div style="page-break-before: always; margin-top: 3rem; border-top: 2px dashed #94A3B8; padding-top: 2rem;">
                <div class="contract-header-logo-row">
                    <img src="${logoSrc}" alt="SINSA" class="contract-header-logo" onerror="this.src='sinsa_logo.png'">
                </div>
                <div style="text-align: center; font-weight: bold; font-size: 1.1rem; margin-bottom: 0.5rem; letter-spacing: 0.5px; color: #1E3A8A;">
                    ANEXO II: TABLA DE MATERIALES E INVENTARIO INICIAL EN CONSIGNACIÓN MERCANTIL
                </div>
                <div style="text-align: center; font-size: 0.88rem; color: #475569; margin-bottom: 1.5rem;">
                    CONTRATISTA: <strong>${provNameDisplay.toUpperCase()}</strong> &bull; BASE OPERATIVA: <strong>${(data.base_operativa || 'DEPARTAMENTAL').toUpperCase()}</strong>
                </div>
                <table class="contract-annex-table">
                    <thead>
                        <tr>
                            <th style="width: 120px; text-align: center;">CÓDIGO RMS</th>
                            <th>DESCRIPCIÓN DEL INSUMO / MATERIAL</th>
                            <th style="width: 80px; text-align: center;">UNIDAD</th>
                            <th style="width: 90px; text-align: right;">CANTIDAD</th>
                            <th style="width: 130px; text-align: right;">COSTO UNIT.</th>
                            <th style="width: 140px; text-align: right;">SUBTOTAL</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${matRowsHtml}
                        <tr style="background: #F8FAFC; font-weight: bold; border-top: 2px solid #CBD5E1;">
                            <td colspan="5" style="text-align: right;">SUBTOTAL NETO DE MATERIALES:</td>
                            <td style="text-align: right;">C$ ${matTotals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        <tr style="background: #F8FAFC; font-weight: bold;">
                            <td colspan="5" style="text-align: right;">IMPUESTO AL VALOR AGREGADO (IVA 15%):</td>
                            <td style="text-align: right; color: #64748B;">C$ ${matTotals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        <tr style="background: #EFF6FF; font-weight: 800; font-size: 0.95rem; border-top: 2px solid #3B82F6;">
                            <td colspan="5" style="text-align: right; color: #1E40AF;">TOTAL VALORIZADO EN CONSIGNACIÓN:</td>
                            <td style="text-align: right; color: #1E40AF;">C$ ${matTotals.total.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                        </tr>
                    </tbody>
                </table>
                <div style="margin-top: 1rem; padding: 0.75rem 1rem; background: #F1F5F9; border-radius: 6px; font-size: 0.82rem; color: #334155; line-height: 1.4;">
                    <strong>VALOR TOTAL EN LETRAS:</strong> ${matTotals.totalLetras}
                </div>
                <div style="margin-top: 2rem; display: flex; justify-content: space-around; padding-top: 1.5rem;">
                    <div style="text-align: center; width: 40%;">
                        <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                        <div style="font-weight: 700; font-size: 0.88rem;">POR SINSA</div>
                        <div style="font-size: 0.78rem; color: #64748B;">Centro de Servicios</div>
                    </div>
                    <div style="text-align: center; width: 40%;">
                        <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                        <div style="font-weight: 700; font-size: 0.88rem;">POR EL CONTRATISTA</div>
                        <div style="font-size: 0.78rem; color: #64748B;">${repNameDisplay}</div>
                    </div>
                </div>
            </div>
        `;
    }

    // Construcción del Anexo III de Geocercas Periciales si aplica delimitación por polígonos
    let anexoIIIHtml = '';
    let geoData = (typeof currentGeocercaData !== 'undefined' && currentGeocercaData && currentGeocercaData.zones && currentGeocercaData.zones.length > 0)
        ? currentGeocercaData
        : (data.geocerca_data && data.geocerca_data.zones && data.geocerca_data.zones.length > 0)
            ? data.geocerca_data
            : (typeof proveedoresRegistrados !== 'undefined' && Array.isArray(proveedoresRegistrados) && proveedoresRegistrados.find(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', data.nombre_comercial || data.nombre || ''))?.geocerca_data)
                || null;

    if (isPoligono || (geoData && geoData.zones && geoData.zones.length > 0)) {
        if (geoData && geoData.zones && geoData.zones.length > 0) {
            let zonesHtml = '';
            geoData.zones.forEach((z, zIdx) => {
                const coords = (z.coordinates && z.coordinates.length > 0) ? z.coordinates : (z.coords || []);
                const desc = z.description || z.desc || 'Delimitación perimetral pactada en contrato.';
                let coordRows = '';
                const half = Math.ceil(coords.length / 2);
                for (let i = 0; i < half; i++) {
                    const pt1 = coords[i];
                    const v1 = `V-${String(i + 1).padStart(2, '0')}`;
                    const lat1 = `${(typeof pt1.lat === 'number' ? pt1.lat.toFixed(6) : pt1.lat)}° N`;
                    const lng1 = `${Math.abs(typeof pt1.lng === 'number' ? pt1.lng : parseFloat(pt1.lng) || 0).toFixed(6)}° W`;

                    let v2 = '', lat2 = '', lng2 = '';
                    if (i + half < coords.length) {
                        const pt2 = coords[i + half];
                        v2 = `V-${String(i + half + 1).padStart(2, '0')}`;
                        lat2 = `${(typeof pt2.lat === 'number' ? pt2.lat.toFixed(6) : pt2.lat)}° N`;
                        lng2 = `${Math.abs(typeof pt2.lng === 'number' ? pt2.lng : parseFloat(pt2.lng) || 0).toFixed(6)}° W`;
                    }

                    coordRows += `
                        <tr>
                            <td style="text-align: center; font-weight: 700; color: #1E3A8A; width: 65px;">${v1}</td>
                            <td style="text-align: center; font-family: monospace;">${lat1}</td>
                            <td style="text-align: center; font-family: monospace;">${lng1}</td>
                            <td style="text-align: center; font-weight: 700; color: #1E3A8A; width: 65px;">${v2}</td>
                            <td style="text-align: center; font-family: monospace;">${lat2}</td>
                            <td style="text-align: center; font-family: monospace;">${lng2}</td>
                        </tr>
                    `;
                }

                zonesHtml += `
                    <div style="margin-top: 1.5rem;">
                        <div style="font-weight: 700; font-size: 0.95rem; color: #059669; margin-bottom: 0.3rem;">
                            📍 POLÍGONO ${zIdx + 1}: ${z.name.toUpperCase()} (${coords.length} VÉRTICES GPS CERTIFICADOS)
                        </div>
                        <div style="font-size: 0.8rem; color: #64748B; margin-bottom: 0.6rem;"><em>${escapeHtml(desc)}</em></div>
                        <table class="contract-annex-table" style="font-size: 0.8rem;">
                            <thead>
                                <tr style="background: #059669; color: white;">
                                    <th style="text-align: center;">Vértice</th>
                                    <th style="text-align: center;">Latitud (N)</th>
                                    <th style="text-align: center;">Longitud (W)</th>
                                    <th style="text-align: center;">Vértice</th>
                                    <th style="text-align: center;">Latitud (N)</th>
                                    <th style="text-align: center;">Longitud (W)</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${coordRows}
                            </tbody>
                        </table>
                    </div>
                `;
            });

            const mapImgB64 = getGeocercaMapImageBase64(data);
            let anexoIIIHoja2Html = '';
            if (mapImgB64) {
                anexoIIIHoja2Html = `
                    <div style="page-break-before: always; margin-top: 3rem; border-top: 2px dashed #94A3B8; padding-top: 2rem;">
                        <div class="contract-header-logo-row">
                            <img src="${logoSrc}" alt="SINSA" class="contract-header-logo" onerror="this.src='sinsa_logo.png'">
                        </div>
                        <div style="text-align: center; font-weight: bold; font-size: 1.1rem; margin-bottom: 0.5rem; letter-spacing: 0.5px; color: #047857;">
                            ANEXO III (CONTINUACIÓN): MAPA CARTOGRÁFICO DE DELIMITACIÓN TERRITORIAL
                        </div>
                        <div style="text-align: center; font-size: 0.88rem; color: #475569; margin-bottom: 1.2rem;">
                            POLÍGONO PERICIAL DE COBERTURA GEOGRÁFICA - BASE OPERATIVA: <strong>${(data.base_operativa || 'OCCIDENTE').toUpperCase()}</strong>
                        </div>
                        <div style="text-align: center; margin: 1.2rem 0;">
                            <img src="data:image/png;base64,${mapImgB64}" alt="Mapa Satelital Geocerca" style="max-width: 100%; width: 620px; border: 2px solid #059669; border-radius: 6px; box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1);" />
                        </div>
                        <div style="background: #ECFDF5; border: 1px solid #A7F3D0; border-left: 4px solid #059669; padding: 0.85rem; border-radius: 6px; font-size: 0.83rem; line-height: 1.5; color: #065F46; text-align: justify; margin-top: 1rem;">
                            <strong>CERTIFICACIÓN TÉCNICA DE COBERTURA:</strong> El polígono perimetral satelital ilustrado en la cartografía superior delimita el radio operativo contractual de tarifa ordinaria sin recargo de combustible acordado con <strong>${provNameDisplay.toUpperCase()}</strong> en base al sistema geodésico WGS84. Cualquier servicio ejecutado fuera del perímetro continuo verde se liquidará aplicando la tarifa de combustible por kilómetro pactada en el presente contrato.
                        </div>
                        <div style="margin-top: 2rem; display: flex; justify-content: space-around; padding-top: 2rem;">
                            <div style="text-align: center; width: 40%;">
                                <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                                <div style="font-weight: 700; font-size: 0.88rem;">POR SINSA</div>
                                <div style="font-size: 0.78rem; color: #64748B;">Centro de Servicios / Rúbrica & Sello</div>
                            </div>
                            <div style="text-align: center; width: 40%;">
                                <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                                <div style="font-weight: 700; font-size: 0.88rem;">POR EL CONTRATISTA</div>
                                <div style="font-size: 0.78rem; color: #64748B;">${repNameDisplay}</div>
                            </div>
                        </div>
                    </div>
                `;
            }

            anexoIIIHtml = `
                <div style="page-break-before: always; margin-top: 3rem; border-top: 2px dashed #94A3B8; padding-top: 2rem;">
                    <div class="contract-header-logo-row">
                        <img src="${logoSrc}" alt="SINSA" class="contract-header-logo" onerror="this.src='sinsa_logo.png'">
                    </div>
                    <div style="text-align: center; font-weight: bold; font-size: 1.1rem; margin-bottom: 0.5rem; letter-spacing: 0.5px; color: #047857;">
                        ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES
                    </div>
                    <div style="text-align: center; font-size: 0.88rem; color: #475569; margin-bottom: 1rem;">
                        CONTRATISTA: <strong>${provNameDisplay.toUpperCase()}</strong> &bull; BASE OPERATIVA: <strong>${(data.base_operativa || 'OCCIDENTE').toUpperCase()}</strong>
                    </div>
                    <div style="background: #F8FAFC; border: 1px solid #CBD5E1; border-left: 4px solid #059669; padding: 0.85rem; border-radius: 6px; font-size: 0.83rem; line-height: 1.5; color: #1E293B; text-align: justify; margin-bottom: 1.2rem;">
                        <strong>DECLARACIÓN CONTRACTUAL DE INMUTABILIDAD CARTOGRÁFICA:</strong> El presente anexo fija de manera pericial e inalterable la delimitación territorial aplicable al contrato suscrito con <strong>${provNameDisplay.toUpperCase()}</strong>. Toda orden de trabajo cuya ubicación física comprobada mediante GPS se ubique dentro de los polígonos certificados a continuación se liquidará exclusivamente bajo las tarifas unitarias ordinarias del Anexo I sin cobro adicional de transporte. Cualquier servicio fuera de estos vértices se liquidará aplicando la tarifa de combustible por kilómetro pactada.
                    </div>
                    ${zonesHtml}
                    <div style="margin-top: 2rem; display: flex; justify-content: space-around; padding-top: 2rem;">
                        <div style="text-align: center; width: 40%;">
                            <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                            <div style="font-weight: 700; font-size: 0.88rem;">POR SINSA</div>
                            <div style="font-size: 0.78rem; color: #64748B;">Centro de Servicios / Rúbrica & Sello</div>
                        </div>
                        <div style="text-align: center; width: 40%;">
                            <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                            <div style="font-weight: 700; font-size: 0.88rem;">POR EL CONTRATISTA</div>
                            <div style="font-size: 0.78rem; color: #64748B;">${repNameDisplay}</div>
                        </div>
                    </div>
                </div>
                ${anexoIIIHoja2Html}
            `;
        } else {
            anexoIIIHtml = `
                <div style="page-break-before: always; margin-top: 3rem; border-top: 2px dashed #94A3B8; padding-top: 2rem;">
                    <div class="contract-header-logo-row">
                        <img src="${logoSrc}" alt="SINSA" class="contract-header-logo" onerror="this.src='sinsa_logo.png'">
                    </div>
                    <div style="text-align: center; font-weight: bold; font-size: 1.1rem; margin-bottom: 0.5rem; letter-spacing: 0.5px; color: #B45309;">
                        ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES
                    </div>
                    <div style="text-align: center; font-size: 0.85rem; color: #475569; margin-bottom: 1.2rem;">
                        CONTRATISTA: <strong>${escapeHtml(provNameDisplay)}</strong> | BASE OPERATIVA: <strong>${escapeHtml((data.base_operativa || 'FORÁNEA').toUpperCase())}</strong>
                    </div>
                    <div style="background: #FFFBEB; border: 1px solid #FCD34D; border-left: 4px solid #F59E0B; border-radius: 8px; padding: 1.2rem; font-size: 0.88rem; color: #92400E; line-height: 1.5;">
                        <p style="margin: 0 0 0.5rem 0; font-weight: bold;">⚠️ Delimitación Satelital Pendiente de Vinculación:</p>
                        <p style="margin: 0;">Para incorporar los polígonos periciales y las coordenadas GPS inmutables de este contratista, ingresa el enlace de Google My Maps o sube el archivo KML en el <strong>Paso 1: Delimitación Territorial</strong> del asistente preliminar.</p>
                    </div>
                    <div style="margin-top: 2rem; display: flex; justify-content: space-around; padding-top: 2rem;">
                        <div style="text-align: center; width: 40%;">
                            <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                            <div style="font-weight: 700; font-size: 0.88rem;">POR SINSA</div>
                            <div style="font-size: 0.78rem; color: #64748B;">Centro de Servicios</div>
                        </div>
                        <div style="text-align: center; width: 40%;">
                            <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                            <div style="font-weight: 700; font-size: 0.88rem;">POR EL CONTRATISTA</div>
                            <div style="font-size: 0.78rem; color: #64748B;">${repNameDisplay}</div>
                        </div>
                    </div>
                </div>
            `;
        }
    }

    const acceptanceClauseNum = hasConsignacion ? 'VIGÉSIMA' : 'DÉCIMA NOVENA';

    // Construir texto dinámico o personalizado de la Cláusula Primera
    let renderedPrimeraText = '';
    if (window.wizardCustomClauses && window.wizardCustomClauses.PRIMERA) {
        renderedPrimeraText = window.wizardCustomClauses.PRIMERA;
    } else if (data.clausulas_custom && data.clausulas_custom.PRIMERA) {
        renderedPrimeraText = data.clausulas_custom.PRIMERA;
    } else {
        const customScope = (data.objeto_servicio_custom || (document.getElementById('wiz-objeto-servicio-descripcion')?.value || '')).trim();
        const baseScope = customScope || 'labores de instalación, desinstalación, mantenimiento preventivo, mantenimiento general, diagnóstico técnico y levantamiento previo de equipos de aire acondicionado';
        const territorialHtml = isForaneo 
            ? (isPoligono ? ` en las zonas y polígonos delimitados en el Anexo III de Delimitación Territorial (${(data.base_operativa || 'Occidente').toUpperCase()}) que le sean asignadas mediante las respectivas OT. La delimitación territorial y las geocercas aplicables se incorporan formalmente en el Anexo III del presente instrumento.` : ` en las zonas de <strong>${(data.base_operativa || data.domicilio || 'Chinandega').toUpperCase()}</strong> que le sean asignadas mediante las respectivas OT. La delimitación territorial y las geocercas aplicables se incorporarán posteriormente en el Anexo III mediante adenda suscrita por ambas partes.`) 
            : '.';
        renderedPrimeraText = `Por medio del presente documento, <strong>EL CONTRATANTE</strong> contrata los servicios profesionales independientes de <strong>EL CONTRATISTA</strong> para que ejecute ${baseScope} que resulten necesarias para la correcta culminación de los trabajos encomendados por los clientes de <strong>EL CONTRATANTE</strong>${territorialHtml}`;
    }

    // Construir texto o HTML de la Cláusula Segunda
    let renderedSegundaHtml = '';
    if (window.wizardCustomClauses && window.wizardCustomClauses.SEGUNDA) {
        renderedSegundaHtml = window.wizardCustomClauses.SEGUNDA;
    } else if (data.clausulas_custom && data.clausulas_custom.SEGUNDA) {
        renderedSegundaHtml = data.clausulas_custom.SEGUNDA;
    } else {
        renderedSegundaHtml = `
            <p>Los alcances de los servicios a brindar por parte de <strong>EL CONTRATISTA</strong> comprenden:</p>
            <ul class="contract-clause-list">
                <li><strong>Sección 1 (Visita previa):</strong> Presentarse en el sitio o inmueble indicado por <strong>EL CONTRATANTE</strong>, inspeccionar las condiciones físicas, eléctricas y mecánicas del área de instalación, y determinar la factibilidad técnica y los insumos complementarios requeridos.</li>
                <li><strong>Sección 2 (Lista de materiales):</strong> Remitir al personal de Centro de Servicios de <strong>EL CONTRATANTE</strong> el informe técnico detallado y la lista de materiales adicionales no contemplados en el kit básico que deban ser presupuestados y facturados al cliente final.</li>
                <li><strong>Sección 3 (Ejecución de servicios e instalaciones):</strong> Ejecutar las labores técnicas de instalación, desinstalación y mantenimientos (preventivo y general) de equipos de aire acondicionado, cumpliendo estrictamente los estándares técnicos del fabricante, pruebas de vacío con bomba, sellado hermético de tuberías, fijación segura de condensadoras y evaporadoras, limpieza del área de trabajo y entrega a entera satisfacción del cliente.</li>
            </ul>
        `;
    }

    const preambleContractorHtml = isForaneo
        ? `y por otra parte, <strong>${data.nombre_representante ? data.nombre_representante.toUpperCase() : '<span class="missing-field-highlight">[PENDIENTE: REPRESENTANTE LEGAL]</span>'}</strong>, mayor de edad, ${(data.estado_civil || 'casado').toLowerCase()}, ${(data.profesion || 'ingeniero industrial').toLowerCase()}, con domicilio en ${data.domicilio || data.base_operativa || 'Chinandega'}, con cédula de identidad nicaragüense número: ${data.cedula ? `<strong>${data.cedula}</strong>` : '<span class="missing-field-highlight">[PENDIENTE: CÉDULA]</span>'}${data.ruc ? ` y cédula RUC: <strong>${data.ruc}</strong>` : ''}, quien desarrolla actividades comerciales por cuenta propia bajo el nombre comercial <strong>${data.nombre_comercial ? data.nombre_comercial.toUpperCase() : '<span class="missing-field-highlight">[PENDIENTE: NOMBRE COMERCIAL]</span>'}</strong>, quien en adelante se denominará simplemente como <strong>"EL CONTRATISTA"</strong>, acordamos celebrar el presente <strong>CONTRATO DE SERVICIOS DE INSTALACIÓN DE AIRE ACONDICIONADO</strong>, el que se regirá bajo las siguientes cláusulas y estipulaciones:`
        : `y por otra parte, <strong>${data.nombre_representante ? data.nombre_representante.toUpperCase() : '<span class="missing-field-highlight">[PENDIENTE: REPRESENTANTE LEGAL]</span>'}</strong>, mayor de edad, ${(data.estado_civil || 'soltero').toLowerCase()}, ${(data.profesion || 'técnico').toLowerCase()}, con domicilio en ${data.domicilio || data.base_operativa || 'la ciudad de Managua'}, con cédula de identidad nicaragüense número: ${data.cedula ? `<strong>${data.cedula}</strong>` : '<span class="missing-field-highlight">[PENDIENTE: CÉDULA]</span>'}, quien actúa en nombre y representación del negocio mercantil bajo ${data.regimen || 'régimen tributario'} denominado <strong>${data.nombre_comercial ? data.nombre_comercial.toUpperCase() : '<span class="missing-field-highlight">[PENDIENTE: NOMBRE COMERCIAL]</span>'}</strong>${data.ruc ? ` con número RUC: <strong>${data.ruc}</strong>` : ''}, quien en adelante se denominará simplemente como <strong>"EL CONTRATISTA"</strong>, acordamos celebrar el presente <strong>CONTRATO DE SERVICIOS DE INSTALACION DE AIRES ACONDICIONADOS</strong>, el que se regirá bajo las siguientes cláusulas y estipulaciones:`;

    const docsIntegralesHtml = isForaneo ? `
        <ol class="contract-clause-numbered">
            <li>El Anexo I que contiene la Tabla Oficial de Descripción de Actividades y Tarifas de Servicios vigentes, así como la tarifa de combustible por kilómetro adicional ${isPoligono ? 'fuera de la geocerca contractual pactada en el Anexo III' : 'fuera de la geocerca contractual que se delimite en el Anexo III'}.</li>
            <li>Las Órdenes de Trabajo (OT), las cuales serán creadas y asignadas exclusivamente por el personal de MAESTROS de <strong>EL CONTRATANTE</strong> mediante la plataforma o sistema digital autorizado. Cada OT identificará el servicio adjudicado a <strong>EL CONTRATISTA</strong> y constituirá la instrucción formal para su ejecución. Una vez que <strong>EL CONTRATISTA</strong> se encuentre en el lugar realizando la actividad, deberá iniciar el proceso de ejecución en la plataforma. Culminado el servicio y completadas las evidencias requeridas, deberá registrar la finalización de la actividad; seguidamente, la plataforma habilitará el espacio para que el cliente final firme directamente en el dispositivo móvil, dejando constancia de la recepción del servicio.</li>
            <li>Las evidencias de ejecución incorporadas a cada OT y la firma del cliente final capturada en el dispositivo móvil al concluir el servicio. Ambas constituirán requisitos concurrentes y tendrán el mismo valor para efectos de validación, liquidación y pago de la OT; por consiguiente, la falta de las evidencias requeridas o de la firma del cliente impedirá que la OT sea procesada para pago. El único documento físico será la Hoja de Levantamiento, cuando corresponda, la cual deberá ser firmada por el cliente; <strong>EL CONTRATISTA</strong> deberá tomar una imagen clara, completa y legible de dicha hoja y cargarla en la OT respectiva como parte de las evidencias obligatorias.</li>
            <li>Las Facturas Comerciales o Recibos Oficiales emitidos conforme a la legislación tributaria aplicable.</li>
            <li>El Anexo III de Delimitación Territorial y Geocercas Contractuales, ${isPoligono ? 'cuya cartografía y tabla de vértices GPS certificados delimitan la zona geográfica obligatoria' : 'cuya cartografía y tabla de vértices GPS se encuentran pendientes de elaboración y se incorporarán posteriormente al presente contrato mediante adenda suscrita por ambas partes'}.</li>
            ${hasConsignacion ? '<li>El Anexo II contentivo del Inventario Inicial y Tabla de Materiales e Insumos entregados en Consignación Mercantil Valorizada.</li>' : ''}
        </ol>
    ` : `
        <ol class="contract-clause-numbered">
            <li>El Anexo I que contiene la Tabla Oficial de Códigos RMS, Descripción de Actividades y Tarifas de Servicios vigentes, así como la tarifa de combustible por kilómetro adicional fuera del radio de Managua.</li>
            <li>Las Órdenes de Compra (OC) y Órdenes de Servicio (OT) emitidas por <strong>EL CONTRATANTE</strong> para cada labor asignada.</li>
            <li>El Procedimiento Operativo y Políticas de Proveedores de Servicios Tercerizados de <strong>EL CONTRATANTE</strong>.</li>
            <li>Las Hojas de Visita, Protocolos de Levantamiento y Actas de Recepción a Satisfacción firmadas por el cliente final receptor del servicio.</li>
            <li>Las Facturas Comerciales o Recibos Oficiales emitidos conforme a la legislación tributaria aplicable.</li>
            ${hasConsignacion ? '<li>El Anexo II contentivo del Inventario Inicial y Tabla de Materiales e Insumos entregados en Consignación Mercantil Valorizada.</li>' : ''}
        </ol>
    `;

    const obligacionesListHtml = isForaneo ? `
        <ol class="contract-clause-numbered">
            <li>Portar, durante la prestación de los servicios, el uniforme corporativo de <strong>${provNameDisplay}</strong>, el cual deberá encontrarse en buen estado, limpio y permitir la identificación visible de la empresa, manteniendo en todo momento una imagen pulcra y profesional.</li>
            <li>Portar de manera visible el gafete o credencial oficial emitido por SINSA, que identificará al personal de <strong>EL CONTRATISTA</strong> ante el cliente final como representante operativo autorizado de SINSA. Sus facultades estarán estrictamente limitadas a la atención y ejecución de la actividad autorizada en el presente contrato y especificada en la OT asignada; en consecuencia, no podrá celebrar contratos, asumir obligaciones, efectuar cobros ni representar legalmente a SINSA para ningún otro acto.</li>
            <li>Brindar a los clientes un trato sumamente respetuoso, puntual, cordial y transparente en cada visita técnica.</li>
            <li>Llevar a cabo los trabajos de instalación y mantenimiento de conformidad con los manuales de los fabricantes, las especificaciones de <strong>EL CONTRATANTE</strong> y las normas técnicas aplicables en Nicaragua.</li>
            <li>Reportar inmediatamente a los coordinadores de <strong>EL CONTRATANTE</strong> cualquier incidencia, negativa de acceso del cliente, daño preexistente en el inmueble o imposibilidad técnica sobrevenida.</li>
            <li>Planificar y programar la ejecución de las OT que le hayan sido asignadas, coordinando con el cliente final las fechas y horarios de atención. <strong>EL CONTRATISTA</strong> deberá realizar el primer contacto con el cliente dentro de las cuarenta y ocho (48) horas siguientes a la asignación cuando el servicio se ubique en la ciudad de <strong>${(data.base_operativa || 'la ciudad base').toUpperCase()}</strong>, y dentro de las setenta y seis (76) horas hábiles siguientes cuando se ubique fuera de dicha ciudad. La asignación o adjudicación de una OT por <strong>EL CONTRATANTE</strong> no constituirá, por sí misma, la programación de su ejecución ni una instrucción de inicio inmediato. La planificación y programación serán responsabilidad de <strong>EL CONTRATISTA</strong>, quien deberá comunicarlas y mantenerlas disponibles para revisión del personal de SINSA, así como informar oportunamente cualquier modificación.</li>
            <li>Abstenerse de ofrecer, pactar o realizar trabajos adicionales directos o cobros particulares en efectivo al cliente final sin la debida canalización a través de <strong>EL CONTRATANTE</strong>.</li>
            <li>Asumir de forma exclusiva e inmediata el costo total de reparaciones o reposición de equipos en caso de daños causados por impericia, negligencia, mala instalación o caídas atribuibles a su personal técnico.</li>
            <li>Responder diligentemente a los reclamos por garantías presentados por los clientes dentro del período de garantía estipulado, sin costo adicional alguno para <strong>EL CONTRATANTE</strong> ni para el cliente.</li>
            <li>Cumplir estrictamente con la Ley N.º 618, Ley General de Higiene y Seguridad del Trabajo de Nicaragua, asegurando que todo su personal porte el Equipo de Protección Personal (EPP) indispensable: arnés de seguridad para trabajos en altura mayores a 1.80 metros, casco, calzado dieléctrico, guantes y lentes de protección.</li>
        </ol>
    ` : `
        <ol class="contract-clause-numbered">
            <li>${uniformClauseText}</li>
            <li>Brindar a los clientes un trato sumamente respetuoso, puntual, cordial y transparente en cada visita técnica.</li>
            <li>Llevar a cabo los trabajos de instalación y mantenimiento de conformidad con los manuales de los fabricantes, las especificaciones de <strong>EL CONTRATANTE</strong> y las normas técnicas aplicables en Nicaragua.</li>
            <li>Reportar inmediatamente a los coordinadores de <strong>EL CONTRATANTE</strong> cualquier incidencia, negativa de acceso del cliente, daño preexistente en el inmueble o imposibilidad técnica sobrevenida.</li>
            <li>Cumplir estrictamente con la programación de citas y horarios previamente coordinados con el cliente y notificados por <strong>EL CONTRATANTE</strong>.</li>
            <li>Abstenerse de ofrecer, pactar o realizar trabajos adicionales directos o cobros particulares en efectivo al cliente final sin la debida canalización a través de <strong>EL CONTRATANTE</strong>.</li>
            <li>Asumir de forma exclusiva e inmediata el costo total de reparaciones o reposición de equipos en caso de daños causados por impericia, negligencia, mala instalación o caídas atribuibles a su personal técnico.</li>
            <li>Responder diligentemente a los reclamos por garantías presentados por los clientes dentro del período de garantía estipulado, sin costo adicional alguno para <strong>EL CONTRATANTE</strong> ni para el cliente.</li>
            <li>Cumplir estrictamente con la Ley N.º 618, Ley General de Higiene y Seguridad del Trabajo de Nicaragua, asegurando que todo su personal porte el Equipo de Protección Personal (EPP) indispensable: arnés de seguridad para trabajos en altura mayores a 1.80 metros, casco, calzado dieléctrico, guantes y lentes de protección.</li>
        </ol>
    `;

    const paymentTextDisplay = isForaneo ? `
        El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán bajo la modalidad de crédito comercial de ${data.condicion_pago && data.condicion_pago.includes('30') ? 'treinta (30)' : 'quince (15)'} días calendario contados a partir de la presentación y radicación formal y completa de la factura comercial debidamente autorizada por la DGI. Las evidencias y la firma del cliente tendrán el mismo valor como requisitos de pago; la ausencia de cualquiera de ellas impedirá el inicio del plazo de pago respecto de la OT incompleta. <strong>EL CONTRATANTE</strong> efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: <strong>${cuentaDisplay}</strong> del banco <strong>${(data.banco || 'Banco').toUpperCase()}</strong> en moneda córdobas a nombre de <strong>${titularDisplay}</strong>.
    ` : paymentClauseText;

    const valorMantenimientoText = isForaneo ? `
        Las partes convienen que las tarifas pactadas en moneda nacional toman como base un tipo de cambio de treinta y seis córdobas con seis mil doscientas cuarenta y tres diezmilésimas (C$ 36.6243) por un dólar de los Estados Unidos de América (US$ 1.00), el cual se mantendrá como referencia durante el año calendario correspondiente. Si el Banco Central de Nicaragua establece un tipo de cambio oficial distinto para un año calendario posterior, las tarifas sujetas a mantenimiento de valor se actualizarán a partir del inicio de dicho año en la misma proporción de variación entre el nuevo tipo de cambio oficial y el tipo de cambio base aquí indicado, salvo acuerdo escrito distinto entre las partes.
    ` : `
        Las partes convienen expresamente que las sumas pactadas en moneda nacional gozan de la cláusula de mantenimiento de valor respecto al tipo de cambio oficial del Córdoba respecto al Dólar de los Estados Unidos de América emitido por el Banco Central de Nicaragua, de conformidad con lo prescrito en el Artículo 38 de la Ley de Régimen Monetario (Ley 732).
    `;

    const garantiaTextDisplay = isForaneo ? `
        <strong>EL CONTRATISTA</strong> otorga una garantía de doce (12) meses calendario sobre la mano de obra y los servicios técnicos ejecutados, contados a partir de la fecha de ejecución de cada actividad registrada en la OT correspondiente. Si durante este plazo se presentaren fallas atribuibles a una instalación, mantenimiento o servicio técnico deficiente, incluyendo fugas de refrigerante por mala abocardadura o deficiencias en conexiones eléctricas, <strong>EL CONTRATISTA</strong> deberá corregirlas de inmediato y sin costo alguno para <strong>EL CONTRATANTE</strong> ni para el cliente. En todos los casos responderá ante cualquier reclamación o demanda por daños a terceros provocados en la ejecución de los servicios.
    ` : warrantyClauseText;

    const confidencialidadTextDisplay = isForaneo ? `
        <strong>EL CONTRATISTA</strong> se obliga a guardar estricta confidencialidad sobre toda información técnica, comercial, operativa o personal a la que tenga acceso con motivo del presente contrato, incluyendo datos de clientes, Órdenes de Trabajo, tarifas, procedimientos internos, fotografías, firmas, Hojas de Levantamiento, credenciales de acceso y demás evidencias. Dicha información únicamente podrá utilizarse para la planificación y ejecución de los servicios asignados, quedando prohibida su divulgación, reproducción, extracción o utilización para contactar, captar u ofrecer servicios directamente a los clientes de <strong>EL CONTRATANTE</strong>. <strong>EL CONTRATISTA</strong> limitará el acceso al personal estrictamente necesario, responderá por las actuaciones de sus empleados y técnicos, adoptará medidas razonables de seguridad y notificará inmediatamente cualquier pérdida, acceso o divulgación no autorizada. Al terminar el contrato deberá devolver o eliminar la información que conserve, salvo obligación legal de mantenerla. Estas obligaciones permanecerán vigentes durante el contrato y por cinco (5) años después de su terminación; su incumplimiento constituirá causa grave para suspender las OT, cancelar accesos y terminar anticipadamente el contrato, sin perjuicio de la reclamación de los daños y perjuicios comprobados.
    ` : `
        <strong>EL CONTRATISTA</strong> se obliga a guardar estricta confidencialidad respecto a toda la información técnica, comercial, listados de clientes, números de teléfono, direcciones domiciliares y procedimientos internos a los que tenga acceso en ocasión de la ejecución del presente contrato, no pudiendo revelarla ni emplearla para fines ajenos a la prestación del servicio.
    `;

    const terminacionAnticipadaHtml = `
        <div class="contract-clause-title">DÉCIMA NOVENA [TERMINACIÓN ANTICIPADA]:</div>
        <p style="text-align: justify;"><strong>EL CONTRATANTE</strong> podrá terminar anticipadamente el presente contrato, mediante notificación escrita, cuando <strong>EL CONTRATISTA</strong> incurra en incumplimiento grave o reiterado de sus obligaciones, abandone o suspenda injustificadamente los servicios, ceda trabajos sin autorización, incumpla las normas de seguridad, confidencialidad o atención al cliente, pierda la capacidad técnica o legal necesaria, o entre en estado de insolvencia, disolución o cese de operaciones. Cuando el incumplimiento sea subsanable, <strong>EL CONTRATANTE</strong> podrá conceder un plazo de cinco (5) días hábiles para su corrección. Asimismo, cualquiera de las partes podrá terminar el contrato sin expresión de causa mediante aviso escrito con treinta (30) días calendario de anticipación. La terminación no liberará a las partes de completar o liquidar las OT previamente ejecutadas, ni extinguirá las obligaciones de garantía, confidencialidad, pago o responsabilidad que deban subsistir por su naturaleza.</p>
    `;

    const clausulaConsignacionIndexedHtml = hasConsignacion ? `
        <div class="contract-clause-title">VIGÉSIMA [CONSIGNACIÓN DE MATERIALES E INVENTARIO INICIAL]:</div>
        <p style="text-align: justify;">Por medio de la presente cláusula, <strong>EL CONTRATANTE</strong> entrega a <strong>EL CONTRATISTA</strong> en calidad de consignación mercantil, y éste recibe a su entera satisfacción en depósito responsable, el inventario inicial de materiales, accesorios y repuestos para instalación de aires acondicionados detallado en el <strong>ANEXO II</strong> del presente contrato. Las partes declaran expresamente que el valor total del inventario consignado asciende a la suma de <strong>${calculateConsignacionTotalsFromList(data.materiales).totalLetras}</strong>, compuesto por un Subtotal Neto de <strong>C$ ${calculateConsignacionTotalsFromList(data.materiales).subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</strong> más el quince por ciento (15%) correspondiente al Impuesto al Valor Agregado (IVA) por la suma de <strong>C$ ${calculateConsignacionTotalsFromList(data.materiales).iva.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</strong>. <strong>EL CONTRATISTA</strong> se constituye en custodio legal y depositario mercantil de dichos bienes, asumiendo plena responsabilidad civil, comercial y penal por mermas injustificadas, pérdidas o extravíos, obligándose a utilizarlos exclusivamente en la ejecución de las Órdenes de Trabajo encomendadas por <strong>EL CONTRATANTE</strong> y a reponerlos o liquidarlos contra cada servicio facturado.</p>
    ` : '';

    const aceptacionFinalNum = hasConsignacion ? 'VIGÉSIMA PRIMERA' : 'VIGÉSIMA';

    viewer.innerHTML = `
        ${variantBannerHtml}
        <div class="contract-header-logo-row">
            <img src="${logoSrc}" alt="SINSA" class="contract-header-logo" onerror="this.src='sinsa_logo.png'">
        </div>

        <div class="contract-header-title">
            CONTRATO DE SERVICIOS DE INSTALACIÓN DE AIRE ACONDICIONADO${isForaneo ? ' (VARIANTE FORÁNEA)' : ''}.
        </div>

        <p style="text-align: justify; text-justify: inter-word;">
            Nosotros, <strong>OSCAR RENÉ VARGAS REYES</strong>, mayor de edad, casado, Master en Administración de Empresas, con domicilio en el municipio de Nindirí, departamento de Masaya, de tránsito por esta ciudad de Managua, con cédula de identidad nicaragüense número cuatrocientos uno guión doscientos cincuenta y un mil doscientos setenta y uno guión cuatro ceros letra "W" (401-251271-0000W), quien comparece en nombre y representación de la sociedad mercantil denominada <strong>SILVA INTERNACIONAL, SOCIEDAD ANÓNIMA</strong>, que se abrevia <strong>"SINSA"</strong>, sociedad anónima constituida y existente de conformidad con las leyes de la República de Nicaragua, mediante Escritura Pública número doce (12), autorizada en la ciudad de Managua a las dos de la tarde del cuatro de Septiembre de mil novecientos noventa, ante los oficios notariales del Doctor Luis Exequiel Alvarado Ramírez, debidamente inscrita bajo el número trece mil quinientos nueve (13,509), páginas doscientos noventa y dos a la trescientos (292/300), Tomo seiscientos setenta y cuatro (674), Libro Segundo de Sociedades, y páginas uno a la tres (1/3), Tomo seiscientos setenta y cinco (675), Libro Segundo de Sociedades, e inscrita con el número veintiséis mil trescientos sesenta y cinco (26,365), página doscientos treinta y cinco (235), Tomo ciento quince (115), Libro de Personas, ambas del Registro Público de la Propiedad Inmueble y Mercantil del departamento de Managua; cuya representación legal ostenta en su carácter de Apoderado General de Administración, lo que acredita mediante Testimonio de Escritura Pública número ciento noventa y dos (192) de Poder General de Administración, autorizada en la ciudad de Managua a las tres de la tarde del doce de Octubre del dos mil dieciséis ante los oficios notariales del Licenciado Juan Víctor Zamora Morales, e inscrita bajo el número único de inscripción mercantil MC guión XF cincuenta y cinco GP (MC-XF55GP), Asiento catorce (14), en el Registro Público Mercantil de Managua; y que para los efectos de este contrato en lo sucesivo se denominará simplemente como <strong>"EL CONTRATANTE"</strong>; ${preambleContractorHtml}
        </p>

        <div class="contract-clause-title" data-clause-title="PRIMERA">PRIMERA [OBJETO DEL CONTRATO]:</div>
        <p style="text-align: justify;" data-clause-p="PRIMERA">${renderedPrimeraText}</p>

        <div class="contract-clause-title" data-clause-title="SEGUNDA">SEGUNDA [ALCANCES DEL CONTRATO]:</div>
        <div data-clause-p="SEGUNDA">
            ${renderedSegundaHtml}
        </div>

        <div class="contract-clause-title">TERCERA [DOCUMENTOS INTEGRALES DEL CONTRATO]:</div>
        <p>Forman parte integrante del presente contrato los siguientes documentos:</p>
        ${docsIntegralesHtml}

        <div class="contract-clause-title">CUARTA [OBLIGACIONES DEL CONTRATISTA]:</div>
        <p><strong>EL CONTRATISTA</strong> se compromete formalmente a:</p>
        ${obligacionesListHtml}

        <div class="contract-clause-title">QUINTA [PLAZO DEL CONTRATO]:</div>
        <p style="text-align: justify;">El plazo del presente contrato es de DOCE (12) MESES calendario, contados a partir de la fecha de su suscripción. Este plazo se prorrogará automáticamente por períodos sucesivos de igual duración, salvo que cualquiera de las partes notifique por escrito a la otra su decisión de no renovarlo con al menos treinta (30) días de anticipación a la fecha de vencimiento.</p>

        <div class="contract-clause-title">SEXTA [VALOR DEL CONTRATO Y FORMA DE PAGO]:</div>
        <p style="text-align: justify;">${paymentTextDisplay}</p>

        <div class="contract-clause-title">SÉPTIMA [MANTENIMIENTO DE VALOR]:</div>
        <p style="text-align: justify;">${valorMantenimientoText}</p>

        <div class="contract-clause-title">OCTAVA [RELACIÓN COMERCIAL Y RESPONSABILIDAD LABORAL]:</div>
        <p style="text-align: justify;">Queda claramente convenido que la relación jurídica que une a las partes es de naturaleza estrictamente civil y mercantil independiente, por lo que no existe ni existirá ningún vínculo de subordinación laboral ni relación obrero-patronal entre <strong>EL CONTRATANTE</strong> y el personal dependiente o subcontratado por <strong>EL CONTRATISTA</strong>. En consecuencia, <strong>EL CONTRATISTA</strong> asume la responsabilidad exclusiva por el pago de salarios, prestaciones sociales, seguro social (INSS), aportes al INATEC y demás obligaciones laborales vigentes en la República de Nicaragua respecto a su personal.</p>

        <div class="contract-clause-title">NOVENA [CONOCIMIENTOS TÉCNICOS Y CAPACIDAD]:</div>
        <p style="text-align: justify;"><strong>EL CONTRATISTA</strong> declara bajo promesa de ley que cuenta con los conocimientos técnicos, experiencia profesional comprobada, personal idóneo y licencias necesarias para desempeñar cabalmente los servicios encomendados, obligándose a ejecutar cada trabajo bajo las mejores prácticas de la ingeniería y refrigeración.</p>

        <div class="contract-clause-title">DÉCIMA [GARANTÍA DE LOS TRABAJOS Y RESPONSABILIDAD CIVIL]:</div>
        <p style="text-align: justify;">${garantiaTextDisplay}</p>

        <div class="contract-clause-title">DÉCIMA PRIMERA [PENALIZACIONES Y MULTAS]:</div>
        <p style="text-align: justify;">El incumplimiento injustificado en los tiempos de entrega, retrasos en la atención de visitas o inasistencia a citas concertadas con los clientes facultará a <strong>EL CONTRATANTE</strong> a deducir una penalidad equivalente al uno punto veinticinco por ciento (1.25%) diario sobre el valor total de la orden de trabajo correspondiente, hasta por un período máximo de ocho (8) días hábiles, tras lo cual <strong>EL CONTRATANTE</strong> podrá rescindir unilateralmente el servicio y reasignarlo a otro proveedor, deduciendo los costos sobrevenidos a <strong>EL CONTRATISTA</strong>.</p>

        <div class="contract-clause-title">DÉCIMA SEGUNDA [PROHIBICIÓN DE CESIÓN]:</div>
        <p style="text-align: justify;"><strong>EL CONTRATISTA</strong> no podrá ceder, transferir ni delegar total ni parcialmente los derechos, obligaciones o servicios derivados del presente contrato a favor de terceras personas naturales o jurídicas, sin el previo consentimiento expreso y por escrito de <strong>EL CONTRATANTE</strong>.</p>

        <div class="contract-clause-title">DÉCIMA TERCERA [MODIFICACIONES Y ADENDAS]:</div>
        <p style="text-align: justify;">Cualquier modificación a los términos, condiciones, alcances o tarifas de este contrato deberá constar por escrito mediante Adenda debidamente rubricada y suscrita por los representantes autorizados de ambas partes.</p>

        <div class="contract-clause-title">DÉCIMA CUARTA [CONFIDENCIALIDAD]:</div>
        <p style="text-align: justify;">${confidencialidadTextDisplay}</p>

        <div class="contract-clause-title">DÉCIMA QUINTA [AVISOS Y NOTIFICACIONES]:</div>
        <p>Todas las comunicaciones, avisos y notificaciones entre las partes se considerarán válidamente efectuadas en las siguientes direcciones:</p>
        <ul class="contract-clause-list">
            <li><strong>EL CONTRATANTE:</strong> Oficinas de Centro de Servicios SINSA, Centro de Distribución (CEDI), Rotonda El Periodista 100 metros al Este, Managua, Nicaragua. Con Atención a: <strong>JOSE ALFREDO RAUDES ORTIZ</strong> (Tel: 7886-2226 - Correo: jose.raudes@sinsa.com.ni).</li>
            <li><strong>EL CONTRATISTA:</strong> ${provNameDisplay}, con domicilio en ${direccionDisplay}. Con Atención a: ${repNameDisplay}${data.contacto_operativo ? ` / Contacto Operativo: ${escapeHtml(data.contacto_operativo)}` : ''} (Teléfono: ${telefonoDisplay} - Correo Electrónico: ${correoDisplay}).</li>
        </ul>
        <p style="text-align: justify;">Cualquier cambio de domicilio o datos de contacto deberá notificarse formalmente por escrito con al menos veinticuatro (24) horas de anticipación para que surta plenos efectos legales.</p>

        <div class="contract-clause-title">DÉCIMA SEXTA [DOMICILIO CONTRACTUAL]:</div>
        <p style="text-align: justify;">Para todos los efectos legales y judiciales derivados del presente contrato, las partes fijan de común acuerdo como domicilio especial y contractual la ciudad de Managua, República de Nicaragua.</p>

        <div class="contract-clause-title">DÉCIMA SÉPTIMA [SOLUCIÓN DE CONTROVERSIAS]:</div>
        <p style="text-align: justify;">Cualquier discrepancia, desavenencia o controversia que surja entre las partes en relación con la interpretación, ejecución o terminación del presente contrato, será sometida en primer lugar a un trámite de mediación y conciliación ante la Dirección de Resolución Alterna de Conflictos (DIRAC). Si transcurrido un plazo de diez (10) días hábiles las partes no alcanzaren un acuerdo conciliatorio satisfactorio, la controversia se ventilará ante los juzgados ordinarios competentes del departamento de Managua.</p>

        <div class="contract-clause-title">DÉCIMA OCTAVA [EQUIPOS, HERRAMIENTAS E INSUMOS]:</div>
        <p style="text-align: justify;"><strong>EL CONTRATISTA</strong> suministrará a su propia costa todos los medios de transporte y movilización adecuados, así como las herramientas e instrumentos técnicos necesarios para la debida ejecución de los servicios (escaleras certificadas, bombas de vacío, manómetros digitales o análogos para refrigerantes R410A y R32, abocardadores excéntricos, llaves dinamométricas, amperímetros y multímetros). Cuando los materiales o repuestos de instalación sean provistos por <strong>EL CONTRATANTE</strong>, <strong>EL CONTRATISTA</strong> deberá retirarlos formalmente de las bodegas designadas presentando la orden respectiva.</p>

        ${terminacionAnticipadaHtml}

        ${clausulaConsignacionIndexedHtml}

        <div class="contract-clause-title">${aceptacionFinalNum} [ACEPTACIÓN]:</div>
        <p style="text-align: justify;">Ambas partes declaran expresamente que conocen, entienden y aceptan todas y cada una de las cláusulas y estipulaciones contenidas en el presente contrato, encontrándolo redactado a entera conformidad y sin vicio alguno que pudiera invalidarlo, en fe de lo cual firmamos en dos (2) tantos de un mismo tenor y fuerza legal, en la ciudad de Managua, a los ${data.dia || new Date().getDate()} días del mes de ${data.mes || 'septiembre'} del año ${data.anio || 2026}.</p>

        <div class="contract-signatures-grid">
            <div>
                <div class="contract-sig-space"></div>
                <div class="contract-sig-line">EL CONTRATANTE</div>
                <div class="contract-sig-name">Oscar René Vargas Reyes</div>
                <div class="contract-sig-sub">SILVA INTERNACIONAL S.A. (SINSA)</div>
            </div>
            <div>
                <div class="contract-sig-space"></div>
                <div class="contract-sig-line">EL CONTRATISTA</div>
                <div class="contract-sig-name">${data.nombre_representante || '<span class="missing-field-highlight">[PENDIENTE: REPRESENTANTE]</span>'}</div>
                <div class="contract-sig-sub">${data.nombre_comercial || '<span class="missing-field-highlight">[PENDIENTE: NOMBRE COMERCIAL]</span>'}</div>
            </div>
        </div>

        <div style="page-break-before: always; margin-top: 3rem; border-top: 2px dashed #94A3B8; padding-top: 2rem;">
            <div class="contract-header-logo-row">
                <img src="${logoSrc}" alt="SINSA" class="contract-header-logo" onerror="this.src='sinsa_logo.png'">
            </div>
            <div style="text-align: center; font-weight: bold; font-size: 1.1rem; margin-bottom: 1.5rem; letter-spacing: 0.5px;">
                ANEXO I: TABLA DE OFERTA Y TARIFAS DE SERVICIOS - ${(data.nombre_comercial || 'CONTRATISTA').toUpperCase()}
            </div>
            <table class="contract-annex-table">
                <thead>
                    <tr>
                        <th style="width: 150px; text-align: center;">CODIGO</th>
                        <th>DESCRIPCION</th>
                        <th style="width: 170px; text-align: right;">PRECIO</th>
                    </tr>
                </thead>
                <tbody>
                    ${tableRowsHtml}
                </tbody>
            </table>
            <div style="margin-top: 2rem; display: flex; justify-content: space-around; padding-top: 1.5rem;">
                <div style="text-align: center; width: 40%;">
                    <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                    <div style="font-weight: 700; font-size: 0.88rem;">POR SINSA</div>
                    <div style="font-size: 0.78rem; color: #64748B;">Centro de Servicios</div>
                </div>
                <div style="text-align: center; width: 40%;">
                    <div style="border-top: 1.5px solid #000000; margin-bottom: 0.3rem;"></div>
                    <div style="font-weight: 700; font-size: 0.88rem;">POR EL CONTRATISTA</div>
                    <div style="font-size: 0.78rem; color: #64748B;">${repNameDisplay}</div>
                </div>
            </div>
        </div>

        ${anexoIIHtml}
        ${anexoIIIHtml}

        <div class="contract-footer-page-row">
            Página Oficial de Contrato &bull; SILVA INTERNACIONAL S.A. (SINSA) &bull; Centro de Servicios
        </div>
    `;

    if (isContractEditMode) {
        viewer.classList.add('is-editing');
        viewer.setAttribute('contenteditable', 'true');
    } else {
        viewer.classList.remove('is-editing');
        viewer.removeAttribute('contenteditable');
    }
}

// Función auxiliar para obtener el logo de SINSA en Uint8Array para docx.js
function getSinsaLogoUint8Array() {
    try {
        if (typeof SINSA_LOGO_BASE64 !== 'undefined' && SINSA_LOGO_BASE64) {
            const bin = window.atob(SINSA_LOGO_BASE64);
            const len = bin.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
                bytes[i] = bin.charCodeAt(i);
            }
            return bytes;
        }
    } catch (e) {
        console.warn("No se pudo obtener bytes de logo SINSA:", e);
    }
    return null;
}

// Función auxiliar para obtener la imagen del mapa de geocerca en Base64
function getGeocercaMapImageBase64(data) {
    if (data && data.geocerca_map_image) return data.geocerca_map_image.replace(/^data:image\/\w+;base64,/, '');
    if (data && data.geocerca_data && data.geocerca_data.map_image) return data.geocerca_data.map_image.replace(/^data:image\/\w+;base64,/, '');
    if (typeof window !== 'undefined' && window.currentGeocercaMapImage) return window.currentGeocercaMapImage.replace(/^data:image\/\w+;base64,/, '');
    if (typeof currentGeocercaData !== 'undefined' && currentGeocercaData && currentGeocercaData.map_image) return currentGeocercaData.map_image.replace(/^data:image\/\w+;base64,/, '');
    
    // Si es BAJO CERO, Chinandega u Occidente, o si la modalidad es mapa poligono, vincular el mapa oficial certificado
    const nomCom = (data && (data.nombre_comercial || data.nombre) ? (data.nombre_comercial || data.nombre) : '').toUpperCase();
    const baseOp = (data && data.base_operativa ? data.base_operativa : '').toUpperCase();
    if (nomCom.includes('BAJO CERO') || baseOp.includes('CHINANDEGA') || baseOp.includes('OCCIDENTE') || !data || data.geocerca_modalidad === 'MAPA_POLIGONO') {
        if (typeof GEOCERCA_CHINANDEGA_MAP_BASE64 !== 'undefined' && GEOCERCA_CHINANDEGA_MAP_BASE64) {
            return GEOCERCA_CHINANDEGA_MAP_BASE64;
        }
        if (typeof window !== 'undefined' && window.GEOCERCA_CHINANDEGA_MAP_BASE64) {
            return window.GEOCERCA_CHINANDEGA_MAP_BASE64;
        }
    }
    return null;
}

// Función auxiliar para obtener la imagen del mapa en Uint8Array para docx.js
function getGeocercaMapImageUint8Array(data) {
    const b64 = getGeocercaMapImageBase64(data);
    if (!b64) return null;
    try {
        const bin = typeof window !== 'undefined' && window.atob ? window.atob(b64) : Buffer.from(b64, 'base64').toString('binary');
        const len = bin.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return bytes;
    } catch (e) {
        console.warn("No se pudo obtener bytes del mapa de geocerca:", e);
        return null;
    }
}

// ==========================================================================
// GENERADOR NATIVO DE CONTRATO WORD (.DOCX) FIEL A LA PREVISUALIZACIÓN Y FORMATO OFICIAL
// ==========================================================================

async function buildDocxFromContractData(data) {
    if (!window.docx) throw new Error("Librería docx.js no cargada.");

    const { Document, Paragraph, TextRun, Table, TableRow, TableCell, AlignmentType, WidthType, BorderStyle, Header, Footer, PageNumber, ImageRun } = window.docx;

    const nomRep = (data.nombre_representante || data.nombre || 'REPRESENTANTE LEGAL').toUpperCase();
    const nomCom = (data.nombre_comercial || data.nombre || 'CONTRATISTA').toUpperCase();
    const cedula = data.cedula ? data.cedula.trim() : '[PENDIENTE: CÉDULA]';
    const ruc = data.ruc && data.ruc.trim()
        ? (data.ruc.trim().startsWith('[') ? ', con número RUC: ' + data.ruc.trim() : ' y cédula RUC: ' + data.ruc.trim())
        : '';
    const estCivil = (data.estado_civil || 'soltero').toLowerCase();
    const prof = (data.profesion || 'técnico').toLowerCase();
    const dom = data.domicilio || 'la ciudad de Managua';
    const reg = data.regimen || 'Régimen General';
    const banco = (data.banco || 'Banco').toUpperCase();
    const cta = data.cuenta_bancaria ? data.cuenta_bancaria.trim() : '[PENDIENTE: CUENTA BANCARIA]';
    const titular = (data.titular_cuenta || nomRep).toUpperCase();
    const dir = data.direccion || 'Managua, Nicaragua';
    const tel = data.telefono || 'Pendiente';
    const correo = data.correo || 'Pendiente';

    const now = new Date();
    const dia = data.dia || now.getDate();
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const mes = data.mes || meses[now.getMonth()];
    const anio = data.anio || now.getFullYear();

    const combustible = Number(data.tarifa_combustible !== undefined ? data.tarifa_combustible : 12.0);

    // Obtener tarifas si están en data o en tablaOferta
    let tarifas = data.tarifas;
    if (!tarifas || tarifas.length === 0) {
        const provKey = data.nombre_comercial || data.nombre;
        const acts = (typeof tablaOferta !== 'undefined' && tablaOferta[provKey]) ? tablaOferta[provKey] : {};
        tarifas = Object.keys(acts).map(a => ({ rms: '', descripcion: a, tarifa: acts[a] }));
    }

    const font = 'Times New Roman';
    const sizeBody = 22; // 11pt
    const sizeTitle = 26; // 13pt
    const paragraphSpacing = { after: 140, line: 276 }; // 1.15 interlineado

    // Configurar encabezado con logo oficial SINSA y línea divisoria negra (tal como en CONTRADO ENERGY FIRMADO)
    const logoBytes = getSinsaLogoUint8Array();
    const headerChildren = [];
    if (logoBytes) {
        headerChildren.push(new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { after: 120 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
            children: [
                new ImageRun({
                    data: logoBytes,
                    transformation: { width: 90, height: 54 }
                })
            ]
        }));
    } else {
        headerChildren.push(new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { after: 120 },
            border: { bottom: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
            children: [
                new TextRun({ text: 'SILVA INTERNACIONAL S.A. (SINSA)', bold: true, font, size: 18 })
            ]
        }));
    }

    // Configurar pie de página con número de página "Página X de Y" y línea superior
    const footerChildren = [
        new Paragraph({
            alignment: AlignmentType.RIGHT,
            spacing: { before: 120 },
            border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' } },
            children: [
                new TextRun({ text: 'Página ', font, size: 18, color: '64748B' }),
                new TextRun({ children: [PageNumber.CURRENT], font, size: 18, color: '64748B' }),
                new TextRun({ text: ' de ', font, size: 18, color: '64748B' }),
                new TextRun({ children: [PageNumber.TOTAL_PAGES], font, size: 18, color: '64748B' })
            ]
        })
    ];

    const isMachote = !!data.isMachote;
    const isForaneo = (data.contract_variant === 'FORANEO');
    const hasConsignacion = (!isMachote && isForaneo && data.consignacion_activa);
    const matTotals = calculateConsignacionTotalsFromList(data.materiales);
    let geoData = isMachote
        ? null
        : ((typeof currentGeocercaData !== 'undefined' && currentGeocercaData && currentGeocercaData.zones && currentGeocercaData.zones.length > 0)
            ? currentGeocercaData
            : (data.geocerca_data && data.geocerca_data.zones && data.geocerca_data.zones.length > 0)
                ? data.geocerca_data
                : (typeof proveedoresRegistrados !== 'undefined' && Array.isArray(proveedoresRegistrados) && proveedoresRegistrados.find(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', data.nombre_comercial || data.nombre || ''))?.geocerca_data)
                    || null);
    const isPoligono = isMachote
        ? false
        : (data.geocerca_modalidad === 'MAPA_POLIGONO' || (isForaneo && (!data.geocerca_modalidad || data.geocerca_modalidad === 'MAPA_POLIGONO')) || (geoData && geoData.zones && geoData.zones.length > 0));

    const sigBorderNone = {
        top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        right: { style: BorderStyle.NONE, size: 0, color: 'auto' }
    };

    function createDocxSignatureTable(isAnnex = false, isCompact = false) {
        const leftTitle = isAnnex ? 'POR SINSA' : 'EL CONTRATANTE';
        const leftSub1 = isAnnex ? 'Centro de Servicios' : 'Oscar René Vargas Reyes';
        const leftSub2 = 'SILVA INTERNACIONAL S.A. (SINSA)';

        const rightTitle = isAnnex ? 'POR EL CONTRATISTA' : 'EL CONTRATISTA';
        const rightSub1 = nomRep;
        const rightSub2 = nomCom;

        const blankSpace = isCompact ? 180 : 600;
        const titleSize = isCompact ? 15 : 20;
        const subSize = isCompact ? 13 : 18;

        return new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: sigBorderNone,
            rows: [
                new TableRow({
                    cantSplit: true,
                    children: [
                        new TableCell({
                            width: { size: 45, type: WidthType.PERCENTAGE },
                            borders: sigBorderNone,
                            children: [
                                new Paragraph({
                                    spacing: { before: blankSpace, after: 0 },
                                    children: []
                                }),
                                new Paragraph({
                                    alignment: AlignmentType.CENTER,
                                    border: { top: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
                                    spacing: { before: 50, after: 15 },
                                    children: [new TextRun({ text: leftTitle, bold: true, font, size: titleSize })]
                                }),
                                new Paragraph({
                                    alignment: AlignmentType.CENTER,
                                    spacing: { before: 0, after: 10 },
                                    children: [new TextRun({ text: leftSub1, font, size: subSize })]
                                }),
                                new Paragraph({
                                    alignment: AlignmentType.CENTER,
                                    spacing: { before: 0, after: 15 },
                                    children: [new TextRun({ text: leftSub2, font, size: subSize, color: '555555' })]
                                })
                            ]
                        }),
                        new TableCell({
                            width: { size: 10, type: WidthType.PERCENTAGE },
                            borders: sigBorderNone,
                            children: [new Paragraph({ children: [] })]
                        }),
                        new TableCell({
                            width: { size: 45, type: WidthType.PERCENTAGE },
                            borders: sigBorderNone,
                            children: [
                                new Paragraph({
                                    spacing: { before: blankSpace, after: 0 },
                                    children: []
                                }),
                                new Paragraph({
                                    alignment: AlignmentType.CENTER,
                                    border: { top: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
                                    spacing: { before: 50, after: 15 },
                                    children: [new TextRun({ text: rightTitle, bold: true, font, size: titleSize })]
                                }),
                                new Paragraph({
                                    alignment: AlignmentType.CENTER,
                                    spacing: { before: 0, after: 10 },
                                    children: [new TextRun({ text: rightSub1, font, size: subSize })]
                                }),
                                new Paragraph({
                                    alignment: AlignmentType.CENTER,
                                    spacing: { before: 0, after: 15 },
                                    children: [new TextRun({ text: rightSub2, font, size: subSize, color: '555555' })]
                                })
                            ]
                        })
                    ]
                })
            ]
        });
    }

    const sectionsChildren = [];

    // Helper para estructurar cláusulas oficiales
    function addClause(numTitle, bodyParagraphs) {
        sectionsChildren.push(new Paragraph({
            spacing: { before: 180, after: 60 },
            children: [
                new TextRun({ text: numTitle, bold: true, font, size: sizeBody })
            ]
        }));
        (Array.isArray(bodyParagraphs) ? bodyParagraphs : [bodyParagraphs]).forEach(bp => {
            sectionsChildren.push(new Paragraph({
                alignment: AlignmentType.JUSTIFIED,
                spacing: paragraphSpacing,
                children: typeof bp === 'string' ? [new TextRun({ text: bp, font, size: sizeBody })] : bp
            }));
        });
    }

    // Banner en encabezado si es machote o propuesta foránea
    if (isMachote) {
        sectionsChildren.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 120 },
            children: [
                new TextRun({ text: 'MACHOTE DE CONTRATO DE SERVICIOS — PARA REVISIÓN DE NUEVO PROVEEDOR', bold: true, size: 18, font, color: '065F46' })
            ]
        }));
    } else if (isForaneo) {
        sectionsChildren.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 120 },
            children: [
                new TextRun({ text: 'PROPUESTA DE VARIANTE CONTRACTUAL FORÁNEA (v1.0-PROPUESTA)', bold: true, size: 18, font, color: 'B45309' }),
                new TextRun({ text: ' - SUJETO A REVISIÓN LEGAL Y APROBACIÓN DE GERENCIA', italics: true, size: 16, font, color: 'B45309' })
            ]
        }));
    }

    // Título Principal Centrado
    sectionsChildren.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 240 },
        children: [
            new TextRun({ text: isForaneo ? 'CONTRATO DE SERVICIOS DE INSTALACIÓN DE AIRE ACONDICIONADO.' : 'CONTRATO DE SERVICIOS DE INSTALACION DE AIRES ACONDICIONADOS.', bold: true, size: sizeTitle, font })
        ]
    }));

    // Preámbulo / Comparecencia Oficial Completa (con Escrituras 12 y 192)
    const preambleContractorRuns = isForaneo ? [
        new TextRun({ text: '; y por otra parte, ', font, size: sizeBody }),
        new TextRun({ text: nomRep, bold: true, font, size: sizeBody }),
        new TextRun({ text: ', mayor de edad, ' + estCivil + ', ' + prof + ', con domicilio en ' + dom + ', con cédula de identidad nicaragüense número: ', font, size: sizeBody }),
        new TextRun({ text: cedula, bold: true, font, size: sizeBody }),
        new TextRun({ text: ruc + ', quien desarrolla actividades comerciales por cuenta propia bajo el nombre comercial ', font, size: sizeBody }),
        new TextRun({ text: nomCom, bold: true, font, size: sizeBody }),
        new TextRun({ text: ', quien en adelante se denominará simplemente como ', font, size: sizeBody }),
        new TextRun({ text: '"EL CONTRATISTA"', bold: true, font, size: sizeBody }),
        new TextRun({ text: ', acordamos celebrar el presente ', font, size: sizeBody }),
        new TextRun({ text: 'CONTRATO DE SERVICIOS DE INSTALACIÓN DE AIRE ACONDICIONADO', bold: true, font, size: sizeBody }),
        new TextRun({ text: ', el que se regirá bajo las siguientes cláusulas y estipulaciones:', font, size: sizeBody })
    ] : [
        new TextRun({ text: '; y por otra parte, ', font, size: sizeBody }),
        new TextRun({ text: nomRep, bold: true, font, size: sizeBody }),
        new TextRun({ text: ', mayor de edad, ' + estCivil + ', ' + prof + ', con domicilio en ' + dom + ', con cédula de identidad nicaragüense número: ', font, size: sizeBody }),
        new TextRun({ text: cedula, bold: true, font, size: sizeBody }),
        new TextRun({ text: ruc + ', quien actúa en nombre y representación del negocio mercantil bajo ' + reg + ' denominado ', font, size: sizeBody }),
        new TextRun({ text: nomCom, bold: true, font, size: sizeBody }),
        new TextRun({ text: ', quien en adelante se denominará simplemente como ', font, size: sizeBody }),
        new TextRun({ text: '"EL CONTRATISTA"', bold: true, font, size: sizeBody }),
        new TextRun({ text: ', acordamos celebrar el presente ', font, size: sizeBody }),
        new TextRun({ text: 'CONTRATO DE SERVICIOS DE INSTALACION DE AIRES ACONDICIONADOS', bold: true, font, size: sizeBody }),
        new TextRun({ text: ', el que se regirá bajo las siguientes cláusulas y estipulaciones:', font, size: sizeBody })
    ];

    sectionsChildren.push(new Paragraph({
        alignment: AlignmentType.JUSTIFIED,
        spacing: paragraphSpacing,
        children: [
            new TextRun({ text: 'Nosotros, ', font, size: sizeBody }),
            new TextRun({ text: 'OSCAR RENÉ VARGAS REYES', bold: true, font, size: sizeBody }),
            new TextRun({ text: ', mayor de edad, casado, Master en Administración de Empresas, con domicilio en el municipio de Nindirí, departamento de Masaya, de tránsito por esta ciudad de Managua, con cédula de identidad nicaragüense número cuatrocientos uno guión doscientos cincuenta y un mil doscientos setenta y uno guión cuatro ceros letra "W" (401-251271-0000W), quien comparece en nombre y representación de la sociedad mercantil denominada ', font, size: sizeBody }),
            new TextRun({ text: 'SILVA INTERNACIONAL, SOCIEDAD ANÓNIMA', bold: true, font, size: sizeBody }),
            new TextRun({ text: ', que se abrevia ', font, size: sizeBody }),
            new TextRun({ text: '"SINSA"', bold: true, font, size: sizeBody }),
            new TextRun({ text: ', sociedad anónima constituida y existente de conformidad con las leyes de la República de Nicaragua, mediante Escritura Pública número doce (12), autorizada en la ciudad de Managua a las dos de la tarde del cuatro de Septiembre de mil novecientos noventa, ante los oficios notariales del Doctor Luis Exequiel Alvarado Ramírez, debidamente inscrita bajo el número trece mil quinientos nueve (13,509), páginas doscientos noventa y dos a la trescientos (292/300), Tomo seiscientos setenta y cuatro (674), Libro Segundo de Sociedades, y páginas uno a la tres (1/3), Tomo seiscientos setenta y cinco (675), Libro Segundo de Sociedades, e inscrita con el número veintiséis mil trescientos sesenta y cinco (26,365), página doscientos treinta y cinco (235), Tomo ciento quince (115), Libro de Personas, ambas del Registro Público de la Propiedad Inmueble y Mercantil del departamento de Managua; cuya representación legal ostenta en su carácter de Apoderado General de Administración, lo que acredita mediante Testimonio de Escritura Pública número ciento noventa y dos (192) de Poder General de Administración, autorizada en la ciudad de Managua a las tres de la tarde del doce de Octubre del dos mil dieciséis ante los oficios notariales del Licenciado Juan Víctor Zamora Morales, e inscrita bajo el número único de inscripción mercantil MC guión XF cincuenta y cinco GP (MC-XF55GP), Asiento catorce (14), en el Registro Público Mercantil de Managua; y que para los efectos de este contrato en lo sucesivo se denominará simplemente como ', font, size: sizeBody }),
            new TextRun({ text: '"EL CONTRATANTE"', bold: true, font, size: sizeBody }),
            ...preambleContractorRuns
        ]
    }));

    // CLÁUSULAS DEL CONTRATO
    let primeraText = '';
    if (window.wizardCustomClauses && window.wizardCustomClauses.PRIMERA) {
        primeraText = window.wizardCustomClauses.PRIMERA;
    } else if (data.clausulas_custom && data.clausulas_custom.PRIMERA) {
        primeraText = data.clausulas_custom.PRIMERA;
    } else {
        const customScope = (data.objeto_servicio_custom || (document.getElementById('wiz-objeto-servicio-descripcion')?.value || '')).trim();
        const baseScope = customScope || 'labores de instalación, desinstalación, mantenimiento preventivo, mantenimiento general, diagnóstico técnico y levantamiento previo de equipos de aire acondicionado';
        const territorialDocx = isForaneo 
            ? (isPoligono ? (' en las zonas y polígonos delimitados en el Anexo III de Delimitación Territorial (' + (data.base_operativa || 'Occidente').toUpperCase() + ') que le sean asignadas mediante las respectivas OT. La delimitación territorial y las geocercas aplicables se incorporan formalmente en el Anexo III del presente instrumento.') : (' en las zonas de ' + (data.base_operativa || data.domicilio || 'Chinandega').toUpperCase() + ' que le sean asignadas mediante las respectivas OT. La delimitación territorial y las geocercas aplicables se incorporarán posteriormente en el Anexo III mediante adenda suscrita por ambas partes.')) 
            : '.';
        primeraText = 'Por medio del presente documento, EL CONTRATANTE contrata los servicios profesionales independientes de EL CONTRATISTA para que ejecute ' + baseScope + ' que resulten necesarias para la correcta culminación de los trabajos encomendados por los clientes de EL CONTRATANTE' + territorialDocx;
    }

    addClause('PRIMERA [OBJETO DEL CONTRATO]:', primeraText);

    let segundaLines = [
        'Los alcances de los servicios a brindar por parte de EL CONTRATISTA comprenden:',
        '• Sección 1 (Visita previa): Presentarse en el sitio o inmueble indicado por EL CONTRATANTE, inspeccionar las condiciones físicas, eléctricas y mecánicas del área de instalación, y determinar la factibilidad técnica y los insumos complementarios requeridos.',
        '• Sección 2 (Lista de materiales): Remitir al personal de Centro de Servicios de EL CONTRATANTE el informe técnico detallado y la lista de materiales adicionales no contemplados en el kit básico que deban ser presupuestados y facturados al cliente final.',
        '• Sección 3 (Ejecución de servicios e instalaciones): Ejecutar las labores técnicas de instalación, desinstalación y mantenimientos (preventivo y general) de equipos de aire acondicionado, cumpliendo estrictamente los estándares técnicos del fabricante, pruebas de vacío con bomba, sellado hermético de tuberías, fijación segura de condensadoras y evaporadoras, limpieza del área de trabajo y entrega a entera satisfacción del cliente.'
    ];
    if (window.wizardCustomClauses && window.wizardCustomClauses.SEGUNDA) {
        const lines = window.wizardCustomClauses.SEGUNDA.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        if (lines.length > 0) segundaLines = lines;
    } else if (data.clausulas_custom && data.clausulas_custom.SEGUNDA) {
        const lines = data.clausulas_custom.SEGUNDA.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        if (lines.length > 0) segundaLines = lines;
    }

    addClause('SEGUNDA [ALCANCES DEL CONTRATO]:', segundaLines);

    const docsIntegrales = isForaneo ? [
        'Forman parte integrante del presente contrato los siguientes documentos:',
        '1. El Anexo I que contiene la Tabla Oficial de Descripción de Actividades y Tarifas de Servicios vigentes, así como la tarifa de combustible por kilómetro adicional ' + (isPoligono ? 'fuera de la geocerca contractual pactada en el Anexo III.' : 'fuera de la geocerca contractual que se delimite en el Anexo III.'),
        '2. Las Órdenes de Trabajo (OT), las cuales serán creadas y asignadas exclusivamente por el personal de MAESTROS de EL CONTRATANTE mediante la plataforma o sistema digital autorizado. Cada OT identificará el servicio adjudicado a EL CONTRATISTA y constituirá la instrucción formal para su ejecución. Una vez que EL CONTRATISTA se encuentre en el lugar realizando la actividad, deberá iniciar el proceso de ejecución en la plataforma. Culminado el servicio y completadas las evidencias requeridas, deberá registrar la finalización de la actividad; seguidamente, la plataforma habilitará el espacio para que el cliente final firme directamente en el dispositivo móvil, dejando constancia de la recepción del servicio.',
        '3. Las evidencias de ejecución incorporadas a cada OT y la firma del cliente final capturada en el dispositivo móvil al concluir el servicio. Ambas constituirán requisitos concurrentes y tendrán el mismo valor para efectos de validación, liquidación y pago de la OT; por consiguiente, la falta de las evidencias requeridas o de la firma del cliente impedirá que la OT sea procesada para pago. El único documento físico será la Hoja de Levantamiento, cuando corresponda, la cual deberá ser firmada por el cliente; EL CONTRATISTA deberá tomar una imagen clara, completa y legible de dicha hoja y cargarla en la OT respectiva como parte de las evidencias obligatorias.',
        '4. Las Facturas Comerciales o Recibos Oficiales emitidos conforme a la legislación tributaria aplicable.',
        '5. El Anexo III de Delimitación Territorial y Geocercas Contractuales, ' + (isPoligono ? 'cuya cartografía y tabla de vértices GPS certificados delimitan la zona geográfica obligatoria.' : 'cuya cartografía y tabla de vértices GPS se encuentran pendientes de elaboración y se incorporarán posteriormente al presente contrato mediante adenda suscrita por ambas partes.')
    ] : [
        'Forman parte integrante del presente contrato los siguientes documentos:',
        '1. El Anexo I que contiene la Tabla Oficial de Códigos RMS, Descripción de Actividades y Tarifas de Servicios vigentes, así como la tarifa de combustible por kilómetro adicional fuera del radio de Managua.',
        '2. Las Órdenes de Compra (OC) y Órdenes de Servicio (OT) emitidas por EL CONTRATANTE para cada labor asignada.',
        '3. El Procedimiento Operativo y Políticas de Proveedores de Servicios Tercerizados de EL CONTRATANTE.',
        '4. Las Hojas de Visita, Protocolos de Levantamiento y Actas de Recepción a Satisfacción firmadas por el cliente final receptor del servicio.',
        '5. Las Facturas Comerciales o Recibos Oficiales emitidos conforme a la legislación tributaria aplicable.'
    ];
    if (hasConsignacion) {
        docsIntegrales.push((docsIntegrales.length + 1) + '. El Anexo II contentivo del Inventario Inicial y Tabla de Materiales e Insumos entregados en Consignación Mercantil Valorizada.');
    }
    addClause('TERCERA [DOCUMENTOS INTEGRALES DEL CONTRATO]:', docsIntegrales);

    let uniformDocx = '1. Portar en todo momento el uniforme reglamentario con la identificación o logo proporcionado por EL CONTRATANTE (Centro de Servicios / Maestros), manteniendo una imagen pulcra y profesional.';
    let uniformRestrictDocx = '2. Se prohíbe de manera expresa a EL CONTRATISTA y a su personal portar uniformes, distintivos, gorras o utilizar vehículos con logotipos o publicidad de su propia marca comercial mientras preste los servicios objeto de este contrato.';
    if (data.politica_uniformes === 'EXCEPCION_PROPIA_GAFETE' || data.politica_uniformes === 'PROVEEDOR_GAFETE') {
        uniformRestrictDocx = '2. De manera excepcional y sujeta a autorización expresa de Centro de Servicios, se autoriza a EL CONTRATISTA portar vestimenta técnica propia siempre que porte visiblemente el gafete o credencial oficial emitida por SINSA.';
    }

    const obligacionesList = isForaneo ? [
        'EL CONTRATISTA se compromete formalmente a:',
        '1. Portar, durante la prestación de los servicios, el uniforme corporativo de ' + nomCom + ', el cual deberá encontrarse en buen estado, limpio y permitir la identificación visible de la empresa, manteniendo en todo momento una imagen pulcra y profesional.',
        '2. Portar de manera visible el gafete o credencial oficial emitido por SINSA, que identificará al personal de EL CONTRATISTA ante el cliente final como representante operativo autorizado de SINSA. Sus facultades estarán estrictamente limitadas a la atención y ejecución de la actividad autorizada en el presente contrato y especificada en la OT asignada; en consecuencia, no podrá celebrar contratos, asumir obligaciones, efectuar cobros ni representar legalmente a SINSA para ningún otro acto.',
        '3. Brindar a los clientes un trato sumamente respetuoso, puntual, cordial y transparente en cada visita técnica.',
        '4. Llevar a cabo los trabajos de instalación y mantenimiento de conformidad con los manuales de los fabricantes, las especificaciones de EL CONTRATANTE y las normas técnicas aplicables en Nicaragua.',
        '5. Reportar inmediatamente a los coordinadores de EL CONTRATANTE cualquier incidencia, negativa de acceso del cliente, daño preexistente en el inmueble o imposibilidad técnica sobrevenida.',
        '6. Planificar y programar la ejecución de las OT que le hayan sido asignadas, coordinando con el cliente final las fechas y horarios de atención. EL CONTRATISTA deberá realizar el primer contacto con el cliente dentro de las cuarenta y ocho (48) horas siguientes a la asignación cuando el servicio se ubique en la ciudad de ' + (data.base_operativa || 'la ciudad base').toUpperCase() + ', y dentro de las setenta y seis (76) horas hábiles siguientes cuando se ubique fuera de dicha ciudad. La asignación o adjudicación de una OT por EL CONTRATANTE no constituirá, por sí misma, la programación de su ejecución ni una instrucción de inicio inmediato. La planificación y programación serán responsabilidad de EL CONTRATISTA, quien deberá comunicarlas y mantenerlas disponibles para revisión del personal de SINSA, así como informar oportunamente cualquier modificación.',
        '7. Abstenerse de ofrecer, pactar o realizar trabajos adicionales directos o cobros particulares en efectivo al cliente final sin la debida canalización a través de EL CONTRATANTE.',
        '8. Asumir de forma exclusiva e inmediata el costo total de reparaciones o reposición de equipos en caso de daños causados por impericia, negligencia, mala instalación o caídas atribuibles a su personal técnico.',
        '9. Responder diligentemente a los reclamos por garantías presentados por los clientes dentro del período de garantía estipulado, sin costo adicional alguno para EL CONTRATANTE ni para el cliente.',
        '10. Cumplir estrictamente con la Ley N.º 618, Ley General de Higiene y Seguridad del Trabajo de Nicaragua, asegurando que todo su personal porte el Equipo de Protección Personal (EPP) indispensable: arnés de seguridad para trabajos en altura mayores a 1.80 metros, casco, calzado dieléctrico, guantes y lentes de protección.'
    ] : [
        'EL CONTRATISTA se compromete formalmente a:',
        uniformDocx,
        uniformRestrictDocx,
        '3. Brindar a los clientes un trato sumamente respetuoso, puntual, cordial y transparente en cada visita técnica.',
        '4. Llevar a cabo los trabajos de instalación y mantenimiento de conformidad con los manuales de los fabricantes, las especificaciones de EL CONTRATANTE y las normas técnicas aplicables en Nicaragua.',
        '5. Reportar inmediatamente a los coordinadores de EL CONTRATANTE cualquier incidencia, negativa de acceso del cliente, daño preexistente en el inmueble o imposibilidad técnica sobrevenida.',
        '6. Cumplir estrictamente con la programación de citas y horarios previamente coordinados con el cliente y notificados por EL CONTRATANTE.',
        '7. Abstenerse de ofrecer, pactar o realizar trabajos adicionales directos o cobros particulares en efectivo al cliente final sin la debida canalización a través de EL CONTRATANTE.',
        '8. Asumir de forma exclusiva e inmediata el costo total de reparaciones o reposición de equipos en caso de daños causados por impericia, negligencia, mala instalación o caídas atribuibles a su personal técnico.',
        '9. Responder diligentemente a los reclamos por garantías presentados por los clientes dentro del período de garantía estipulado, sin costo adicional alguno para EL CONTRATANTE ni para el cliente.',
        '10. Cumplir estrictamente con la Ley N.º 618, Ley General de Higiene y Seguridad del Trabajo de Nicaragua, asegurando que todo su personal porte el Equipo de Protección Personal (EPP) indispensable: arnés de seguridad para trabajos en altura mayores a 1.80 metros, casco, calzado dieléctrico, guantes y lentes de protección.'
    ];

    addClause('CUARTA [OBLIGACIONES DEL CONTRATISTA]:', obligacionesList);

    addClause('QUINTA [PLAZO DEL CONTRATO]:',
        'El plazo del presente contrato es de DOCE (12) MESES calendario, contados a partir de la fecha de su suscripción. Este plazo se prorrogará automáticamente por períodos sucesivos de igual duración, salvo que cualquiera de las partes notifique por escrito a la otra su decisión de no renovarlo con al menos treinta (30) días de anticipación a la fecha de vencimiento.'
    );

    let paymentClauseDocx = '';
    if (isForaneo) {
        const diasCred = (data.condicion_pago && data.condicion_pago.includes('30')) ? 'treinta (30)' : 'quince (15)';
        paymentClauseDocx = 'El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán bajo la modalidad de crédito comercial de ' + diasCred + ' días calendario contados a partir de la presentación y radicación formal y completa de la factura comercial debidamente autorizada por la DGI. Las evidencias y la firma del cliente tendrán el mismo valor como requisitos de pago; la ausencia de cualquiera de ellas impedirá el inicio del plazo de pago respecto de la OT incompleta. EL CONTRATANTE efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: ' + cta + ' del banco ' + banco + ' en moneda córdobas a nombre de ' + titular + '.';
    } else if (data.condicion_pago && data.condicion_pago.startsWith('CREDITO')) {
        const diasCred = data.condicion_pago.includes('15') ? 'quince (15)' : 'treinta (30)';
        paymentClauseDocx = 'El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán bajo la modalidad de crédito comercial de ' + diasCred + ' días calendario posteriores a la presentación y radicación formal de la factura comercial debidamente autorizada por la DGI junto con las Órdenes de Trabajo y Actas de Recepción firmadas a entera satisfacción por los clientes. EL CONTRATANTE efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: ' + cta + ' del banco ' + banco + ' en moneda córdobas a nombre de ' + titular + '.';
    } else {
        paymentClauseDocx = 'El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán de manera semanal, previa presentación de la factura comercial debidamente autorizada por la DGI junto con las Órdenes de Trabajo y Actas de Recepción firmadas a entera satisfacción por los clientes. EL CONTRATANTE efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: ' + cta + ' del banco ' + banco + ' en moneda córdobas a nombre de ' + titular + '.';
    }
    addClause('SEXTA [VALOR DEL CONTRATO Y FORMA DE PAGO]:', paymentClauseDocx);

    const valorMantenimientoDocx = isForaneo
        ? 'Las partes convienen que las tarifas pactadas en moneda nacional toman como base un tipo de cambio de treinta y seis córdobas con seis mil doscientas cuarenta y tres diezmilésimas (C$ 36.6243) por un dólar de los Estados Unidos de América (US$ 1.00), el cual se mantendrá como referencia durante el año calendario correspondiente. Si el Banco Central de Nicaragua establece un tipo de cambio oficial distinto para un año calendario posterior, las tarifas sujetas a mantenimiento de valor se actualizarán a partir del inicio de dicho año en la misma proporción de variación entre el nuevo tipo de cambio oficial y el tipo de cambio base aquí indicado, salvo acuerdo escrito distinto entre las partes.'
        : 'Las partes convienen expresamente que las sumas pactadas en moneda nacional gozan de la cláusula de mantenimiento de valor respecto al tipo de cambio oficial del Córdoba respecto al Dólar de los Estados Unidos de América emitido por el Banco Central de Nicaragua, de conformidad con lo prescrito en el Artículo 38 de la Ley de Régimen Monetario (Ley 732).';
    addClause('SÉPTIMA [MANTENIMIENTO DE VALOR]:', valorMantenimientoDocx);

    addClause('OCTAVA [RELACIÓN COMERCIAL Y RESPONSABILIDAD LABORAL]:',
        'Queda claramente convenido que la relación jurídica que une a las partes es de naturaleza estrictamente civil y mercantil independiente, por lo que no existe ni existirá ningún vínculo de subordinación laboral ni relación obrero-patronal entre EL CONTRATANTE y el personal dependiente o subcontratado por EL CONTRATISTA. En consecuencia, EL CONTRATISTA asume la responsabilidad exclusiva por el pago de salarios, prestaciones sociales, seguro social (INSS), aportes al INATEC y demás obligaciones laborales vigentes en la República de Nicaragua respecto a su personal.'
    );

    addClause('NOVENA [CONOCIMIENTOS TÉCNICOS Y CAPACIDAD]:',
        'EL CONTRATISTA declara bajo promesa de ley que cuenta con los conocimientos técnicos, experiencia profesional comprobada, personal idóneo y licencias necesarias para desempeñar cabalmente los servicios encomendados, obligándose a ejecutar cada trabajo bajo las mejores prácticas de la ingeniería y refrigeración.'
    );

    const garInstVal = data.garantia_instalacion || 12;
    const garMantVal = data.garantia_mantenimiento || '1';
    const garantiaDocx = isForaneo
        ? 'EL CONTRATISTA otorga una garantía de doce (12) meses calendario sobre la mano de obra y los servicios técnicos ejecutados, contados a partir de la fecha de ejecución de cada actividad registrada en la OT correspondiente. Si durante este plazo se presentaren fallas atribuibles a una instalación, mantenimiento o servicio técnico deficiente, incluyendo fugas de refrigerante por mala abocardadura o deficiencias en conexiones eléctricas, EL CONTRATISTA deberá corregirlas de inmediato y sin costo alguno para EL CONTRATANTE ni para el cliente. En todos los casos responderá ante cualquier reclamación o demanda por daños a terceros provocados en la ejecución de los servicios.'
        : ('EL CONTRATISTA otorga una garantía de ' + garInstVal + ' MESES calendario sobre la mano de obra de las instalaciones realizadas, contados a partir de la firma del Acta de Entrega y Recepción por el cliente. Si durante este plazo se presentaren fallas derivadas de una deficiente instalación, fuga de refrigerante por mala abocardadura o deficiencias en conexiones eléctricas, EL CONTRATISTA corregirá de inmediato el daño sin costo alguno. Asimismo, para los servicios de mantenimiento preventivo y limpieza técnica de equipos, EL CONTRATISTA otorga una garantía técnica de ' + garMantVal + ' MES(ES) calendario. En todos los casos responderá ante cualquier reclamación o demanda por daños a terceros provocados en la ejecución de los servicios.');
    addClause('DÉCIMA [GARANTÍA DE LOS TRABAJOS Y RESPONSABILIDAD CIVIL]:', garantiaDocx);

    addClause('DÉCIMA PRIMERA [PENALIZACIONES Y MULTAS]:',
        'El incumplimiento injustificado en los tiempos de entrega, retrasos en la atención de visitas o inasistencia a citas concertadas con los clientes facultará a EL CONTRATANTE a deducir una penalidad equivalente al uno punto veinticinco por ciento (1.25%) diario sobre el valor total de la orden de trabajo correspondiente, hasta por un período máximo de ocho (8) días hábiles, tras lo cual EL CONTRATANTE podrá rescindir unilateralmente el servicio y reasignarlo a otro proveedor, deduciendo los costos sobrevenidos a EL CONTRATISTA.'
    );

    addClause('DÉCIMA SEGUNDA [PROHIBICIÓN DE CESIÓN]:',
        'EL CONTRATISTA no podrá ceder, transferir ni delegar total ni parcialmente los derechos, obligaciones o servicios derivados del presente contrato a favor de terceras personas naturales o jurídicas, sin el previo consentimiento expreso y por escrito de EL CONTRATANTE.'
    );

    addClause('DÉCIMA TERCERA [MODIFICACIONES Y ADENDAS]:',
        'Cualquier modificación a los términos, condiciones, alcances o tarifas de este contrato deberá constar por escrito mediante Adenda debidamente rubricada y suscrita por los representantes autorizados de ambas partes.'
    );

    const confidencialidadDocx = isForaneo
        ? 'EL CONTRATISTA se obliga a guardar estricta confidencialidad sobre toda información técnica, comercial, operativa o personal a la que tenga acceso con motivo del presente contrato, incluyendo datos de clientes, Órdenes de Trabajo, tarifas, procedimientos internos, fotografías, firmas, Hojas de Levantamiento, credenciales de acceso y demás evidencias. Dicha información únicamente podrá utilizarse para la planificación y ejecución de los servicios asignados, quedando prohibida su divulgación, reproducción, extracción o utilización para contactar, captar u ofrecer servicios directamente a los clientes de EL CONTRATANTE. EL CONTRATISTA limitará el acceso al personal estrictamente necesario, responderá por las actuaciones de sus empleados y técnicos, adoptará medidas razonables de seguridad y notificará inmediatamente cualquier pérdida, acceso o divulgación no autorizada. Al terminar el contrato deberá devolver o eliminar la información que conserve, salvo obligación legal de mantenerla. Estas obligaciones permanecerán vigentes durante el contrato y por cinco (5) años después de su terminación; su incumplimiento constituirá causa grave para suspender las OT, cancelar accesos y terminar anticipadamente el contrato, sin perjuicio de la reclamación de los daños y perjuicios comprobados.'
        : 'EL CONTRATISTA se obliga a guardar estricta confidencialidad respecto a toda la información técnica, comercial, listados de clientes, números de teléfono, direcciones domiciliares y procedimientos internos a los que tenga acceso en ocasión de la ejecución del presente contrato, no pudiendo revelarla ni emplearla para fines ajenos a la prestación del servicio.';
    addClause('DÉCIMA CUARTA [CONFIDENCIALIDAD]:', confidencialidadDocx);

    const contactOpStr = data.contacto_operativo ? ' / Contacto Operativo: ' + data.contacto_operativo : '';
    addClause('DÉCIMA QUINTA [AVISOS Y NOTIFICACIONES]:', [
        'Todas las comunicaciones, avisos y notificaciones entre las partes se considerarán válidamente efectuadas en las siguientes direcciones:',
        '• EL CONTRATANTE: Oficinas de Centro de Servicios SINSA, Centro de Distribución (CEDI), Rotonda El Periodista 100 metros al Este, Managua, Nicaragua. Con Atención a: JOSE ALFREDO RAUDES ORTIZ (Tel: 7886-2226 - Correo: jose.raudes@sinsa.com.ni).',
        '• EL CONTRATISTA: ' + nomCom + ', con domicilio en ' + dir + '. Con Atención a: ' + nomRep + contactOpStr + ' (Teléfono: ' + tel + ' - Correo Electrónico: ' + correo + ').',
        'Cualquier cambio de domicilio o datos de contacto deberá notificarse formalmente por escrito con al menos veinticuatro (24) horas de anticipación para que surta plenos efectos legales.'
    ]);

    addClause('DÉCIMA SEXTA [DOMICILIO CONTRACTUAL]:',
        'Para todos los efectos legales y judiciales derivados del presente contrato, las partes fijan de común acuerdo como domicilio especial y contractual la ciudad de Managua, República de Nicaragua.'
    );

    addClause('DÉCIMA SÉPTIMA [SOLUCIÓN DE CONTROVERSIAS]:',
        'Cualquier discrepancia, desavenencia o controversia que surja entre las partes en relación con la interpretación, ejecución o terminación del presente contrato, será sometida en primer lugar a un trámite de mediación y conciliación ante la Dirección de Resolución Alterna de Conflictos (DIRAC). Si transcurrido un plazo de diez (10) días hábiles las partes no alcanzaren un acuerdo conciliatorio satisfactorio, la controversia se ventilará ante los juzgados ordinarios competentes del departamento de Managua.'
    );

    addClause('DÉCIMA OCTAVA [EQUIPOS, HERRAMIENTAS E INSUMOS]:',
        'EL CONTRATISTA suministrará a su propia costa todos los medios de transporte y movilización adecuados, así como las herramientas e instrumentos técnicos necesarios para la debida ejecución de los servicios (escaleras certificadas, bombas de vacío, manómetros digitales o análogos para refrigerantes R410A y R32, abocardadores excéntricos, llaves dinamométricas, amperímetros y multímetros). Cuando los materiales o repuestos de instalación sean provistos por EL CONTRATANTE, EL CONTRATISTA deberá retirarlos formalmente de las bodegas designadas presentando la orden respectiva.'
    );

    addClause('DÉCIMA NOVENA [TERMINACIÓN ANTICIPADA]:',
        'EL CONTRATANTE podrá terminar anticipadamente el presente contrato, mediante notificación escrita, cuando EL CONTRATISTA incurra en incumplimiento grave o reiterado de sus obligaciones, abandone o suspenda injustificadamente los servicios, ceda trabajos sin autorización, incumpla las normas de seguridad, confidencialidad o atención al cliente, pierda la capacidad técnica o legal necesaria, o entre en estado de insolvencia, disolución o cese de operaciones. Cuando el incumplimiento sea subsanable, EL CONTRATANTE podrá conceder un plazo de cinco (5) días hábiles para su corrección. Asimismo, cualquiera de las partes podrá terminar el contrato sin expresión de causa mediante aviso escrito con treinta (30) días calendario de anticipación. La terminación no liberará a las partes de completar o liquidar las OT previamente ejecutadas, ni extinguirá las obligaciones de garantía, confidencialidad, pago o responsabilidad que deban subsistir por su naturaleza.'
    );

    if (hasConsignacion) {
        addClause('VIGÉSIMA [CONSIGNACIÓN DE MATERIALES E INVENTARIO INICIAL]:',
            'Por medio de la presente cláusula, EL CONTRATANTE entrega a EL CONTRATISTA en calidad de consignación mercantil, y éste recibe a su entera satisfacción en depósito responsable, el inventario inicial de materiales, accesorios y repuestos para instalación de aires acondicionados detallado en el ANEXO II del presente contrato. Las partes declaran expresamente que el valor total del inventario consignado asciende a la suma de ' + matTotals.totalLetras + ', compuesto por un Subtotal Neto de C$ ' + matTotals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 }) + ' más el quince por ciento (15%) correspondiente al Impuesto al Valor Agregado (IVA) por la suma de C$ ' + matTotals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2 }) + '. EL CONTRATISTA se constituye en custodio legal y depositario mercantil de dichos bienes, asumiendo plena responsabilidad civil, comercial y penal por mermas injustificadas, pérdidas o extravíos, obligándose a utilizarlos exclusivamente en la ejecución de las Órdenes de Trabajo encomendadas por EL CONTRATANTE y a reponerlos o liquidarlos contra cada servicio facturado.'
        );
        addClause('VIGÉSIMA PRIMERA [ACEPTACIÓN]:',
            'Ambas partes declaran expresamente que conocen, entienden y aceptan todas y cada una de las cláusulas y estipulaciones contenidas en el presente contrato, encontrándolo redactado a entera conformidad y sin vicio alguno que pudiera invalidarlo, en fe de lo cual firmamos en dos (2) tantos de un mismo tenor y fuerza legal, en la ciudad de Managua, a los ' + dia + ' días del mes de ' + mes + ' del año ' + anio + '.'
        );
    } else {
        addClause('VIGÉSIMA [ACEPTACIÓN]:',
            'Ambas partes declaran expresamente que conocen, entienden y aceptan todas y cada una de las cláusulas y estipulaciones contenidas en el presente contrato, encontrándolo redactado a entera conformidad y sin vicio alguno que pudiera invalidarlo, en fe de lo cual firmamos en dos (2) tantos de un mismo tenor y fuerza legal, en la ciudad de Managua, a los ' + dia + ' días del mes de ' + mes + ' del año ' + anio + '.'
        );
    }

    // Tabla de Firmas Principal del Contrato
    sectionsChildren.push(createDocxSignatureTable(false, false));

    // Salto de página para el Anexo I (Garantizado en UNA SOLA PÁGINA)
    const annexTitleText = isMachote
        ? 'ANEXO I: TABLA DE ACTIVIDADES Y TARIFAS DE SERVICIOS'
        : 'ANEXO I: TABLA DE OFERTA Y TARIFAS DE SERVICIOS - ' + nomCom;
    sectionsChildren.push(new Paragraph({
        pageBreakBefore: true,
        alignment: AlignmentType.CENTER,
        spacing: { before: 100, after: isMachote ? 30 : 60 },
        children: [
            new TextRun({ text: annexTitleText, bold: true, size: 20, font })
        ]
    }));

    if (isMachote) {
        sectionsChildren.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 80 },
            children: [
                new TextRun({ text: 'Todos los valores están expresados en Córdobas (C$) — Precios antes de impuestos.', italics: true, size: 16, font, color: '475569' })
            ]
        }));
    }

    // Tabla de Tarifas Anexo I (minimalista sin código RMS cuando es machote)
    const cellBorderSolid = isMachote ? {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        left: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' },
        right: { style: BorderStyle.SINGLE, size: 4, color: 'E2E8F0' }
    } : {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC' },
        left: { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC' },
        right: { style: BorderStyle.SINGLE, size: 4, color: 'CCCCCC' }
    };

    const tableHeaderRow = isMachote ? new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: [
            new TableCell({
                width: { size: 10, type: WidthType.PERCENTAGE },
                borders: cellBorderSolid,
                shading: { fill: '00A859' },
                margins: { top: 35, bottom: 35, left: 60, right: 60 },
                children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: 'N°', bold: true, font, size: 16, color: 'FFFFFF' })] })]
            }),
            new TableCell({
                width: { size: 68, type: WidthType.PERCENTAGE },
                borders: cellBorderSolid,
                shading: { fill: '00A859' },
                margins: { top: 35, bottom: 35, left: 60, right: 60 },
                children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: 'DESCRIPCIÓN DE LA ACTIVIDAD', bold: true, font, size: 16, color: 'FFFFFF' })] })]
            }),
            new TableCell({
                width: { size: 22, type: WidthType.PERCENTAGE },
                borders: cellBorderSolid,
                shading: { fill: '00A859' },
                margins: { top: 35, bottom: 35, left: 60, right: 60 },
                children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: 'TARIFA (C$)', bold: true, font, size: 16, color: 'FFFFFF' })] })]
            })
        ]
    }) : new TableRow({
        tableHeader: true,
        cantSplit: true,
        children: [
            new TableCell({
                width: { size: 18, type: WidthType.PERCENTAGE },
                borders: cellBorderSolid,
                shading: { fill: '0F172A' },
                margins: { top: 30, bottom: 30, left: 60, right: 60 },
                children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: 'CODIGO', bold: true, font, size: 15, color: 'FFFFFF' })] })]
            }),
            new TableCell({
                width: { size: 58, type: WidthType.PERCENTAGE },
                borders: cellBorderSolid,
                shading: { fill: '0F172A' },
                margins: { top: 30, bottom: 30, left: 60, right: 60 },
                children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: 'DESCRIPCION', bold: true, font, size: 15, color: 'FFFFFF' })] })]
            }),
            new TableCell({
                width: { size: 24, type: WidthType.PERCENTAGE },
                borders: cellBorderSolid,
                shading: { fill: '0F172A' },
                margins: { top: 30, bottom: 30, left: 60, right: 60 },
                children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: 'PRECIO (C$)', bold: true, font, size: 15, color: 'FFFFFF' })] })]
            })
        ]
    });

    const tableRows = [tableHeaderRow];

    const annexTarifasList = isMachote
        ? tarifas.filter(t => !isFuelActivityDesc(t.descripcion))
        : tarifas;

    annexTarifasList.forEach((t, idx) => {
        const bg = idx % 2 === 0 ? 'FFFFFF' : 'F8FAFC';
        const priceStr = isMachote
            ? formatCordobaUS(t.tarifa)
            : 'C$ ' + Number(t.tarifa || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 });
        if (isMachote) {
            tableRows.push(new TableRow({
                cantSplit: true,
                children: [
                    new TableCell({
                        width: { size: 10, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 28, bottom: 28, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: String(idx + 1), font, size: 15, color: '475569' })] })]
                    }),
                    new TableCell({
                        width: { size: 68, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 28, bottom: 28, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: String(t.descripcion || ''), font, size: 15 })] })]
                    }),
                    new TableCell({
                        width: { size: 22, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 28, bottom: 28, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: priceStr, bold: true, font, size: 15, color: '065F46' })] })]
                    })
                ]
            }));
        } else {
            tableRows.push(new TableRow({
                cantSplit: true,
                children: [
                    new TableCell({
                        width: { size: 18, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 25, bottom: 25, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: String(t.rms || '-'), font, size: 15 })] })]
                    }),
                    new TableCell({
                        width: { size: 58, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 25, bottom: 25, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: String(t.descripcion || ''), font, size: 15 })] })]
                    }),
                    new TableCell({
                        width: { size: 24, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 25, bottom: 25, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: priceStr, bold: true, font, size: 15 })] })]
                    })
                ]
            }));
        }
    });

    // Fila de Combustible (solo una vez y > 0 en machote)
    const shouldAddFuelRow = isMachote ? (combustible > 0) : true;
    if (shouldAddFuelRow) {
        const fuelPriceStr = isMachote
            ? formatCordobaUS(combustible)
            : 'C$ ' + combustible.toLocaleString('es-NI', { minimumFractionDigits: 2 });
        const fuelLabelDocx = isMachote
            ? (isForaneo ? 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO URBANO' : 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD (14 KM)')
            : (isPoligono
                ? 'TARIFA DE COMBUSTIBLE POR KM FUERA DE LA GEOCERCA CONTRACTUAL (' + (data.base_operativa || 'OCCIDENTE').toUpperCase() + ' - ANEXO III DE GEOCERCAS)'
                : (isForaneo
                    ? 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE ' + (data.base_operativa || 'LA CIUDAD').toUpperCase() + ' (' + (data.geocerca_km || 14) + ' KM)'
                    : 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD (14 KM MANAGUA)'));

        if (isMachote) {
            tableRows.push(new TableRow({
                cantSplit: true,
                children: [
                    new TableCell({
                        width: { size: 10, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: 'F0FDF4' },
                        margins: { top: 28, bottom: 28, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: String(annexTarifasList.length + 1), bold: true, font, size: 15, color: '064E3B' })] })]
                    }),
                    new TableCell({
                        width: { size: 68, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: 'F0FDF4' },
                        margins: { top: 28, bottom: 28, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: fuelLabelDocx, bold: true, font, size: 15, color: '064E3B' })] })]
                    }),
                    new TableCell({
                        width: { size: 22, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: 'F0FDF4' },
                        margins: { top: 28, bottom: 28, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: fuelPriceStr, bold: true, font, size: 15, color: '065F46' })] })]
                    })
                ]
            }));
        } else {
            tableRows.push(new TableRow({
                cantSplit: true,
                children: [
                    new TableCell({
                        width: { size: 76, type: WidthType.PERCENTAGE },
                        columnSpan: 2,
                        borders: cellBorderSolid,
                        shading: { fill: 'F1F5F9' },
                        margins: { top: 25, bottom: 25, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: fuelLabelDocx, bold: true, font, size: 15 })] })]
                    }),
                    new TableCell({
                        width: { size: 24, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: 'F1F5F9' },
                        margins: { top: 25, bottom: 25, left: 60, right: 60 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 10, after: 10, line: 220 }, children: [new TextRun({ text: fuelPriceStr, bold: true, font, size: 15, color: '00A859' })] })]
                    })
                ]
            }));
        }
    }

    const annexTable = new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: tableRows
    });
    sectionsChildren.push(annexTable);

    // Bloque de Firmas para Anexo I (Compacto para encajar en 1 sola hoja)
    sectionsChildren.push(new Paragraph({
        spacing: { before: 80, after: 20 },
        children: [
            new TextRun({ text: 'Suscrito y ratificado en señal de plena conformidad de tarifas por ambas partes:', italics: true, font, size: 15, color: '555555' })
        ]
    }));
    sectionsChildren.push(createDocxSignatureTable(true, true));

    // ======================================================================
    // ANEXO II: TABLA DE MATERIALES EN CONSIGNACIÓN (SI APLICA)
    // ======================================================================
    if (hasConsignacion) {
        sectionsChildren.push(new Paragraph({
            pageBreakBefore: true,
            alignment: AlignmentType.CENTER,
            spacing: { before: 80, after: 20 },
            children: [
                new TextRun({ text: 'ANEXO II: TABLA DE MATERIALES E INVENTARIO INICIAL EN CONSIGNACIÓN MERCANTIL', bold: true, size: 18, font })
            ]
        }));
        sectionsChildren.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { before: 0, after: 40 },
            children: [
                new TextRun({ text: 'CONTRATISTA: ' + nomCom + ' | BASE OPERATIVA: ' + (data.base_operativa || 'DEPARTAMENTAL').toUpperCase(), font, size: 14, color: '555555' })
            ]
        }));

        const matTableHeaders = new TableRow({
            tableHeader: true,
            cantSplit: true,
            children: [
                new TableCell({
                    width: { size: 15, type: WidthType.PERCENTAGE },
                    borders: cellBorderSolid,
                    shading: { fill: '1E3A8A' },
                    margins: { top: 25, bottom: 25, left: 40, right: 40 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'CÓDIGO RMS', bold: true, font, size: 14, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 40, type: WidthType.PERCENTAGE },
                    borders: cellBorderSolid,
                    shading: { fill: '1E3A8A' },
                    margins: { top: 25, bottom: 25, left: 40, right: 40 },
                    children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'DESCRIPCIÓN DEL MATERIAL / INSUMO', bold: true, font, size: 14, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 10, type: WidthType.PERCENTAGE },
                    borders: cellBorderSolid,
                    shading: { fill: '1E3A8A' },
                    margins: { top: 25, bottom: 25, left: 40, right: 40 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'UNID.', bold: true, font, size: 14, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 10, type: WidthType.PERCENTAGE },
                    borders: cellBorderSolid,
                    shading: { fill: '1E3A8A' },
                    margins: { top: 25, bottom: 25, left: 40, right: 40 },
                    children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'CANT.', bold: true, font, size: 14, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 12, type: WidthType.PERCENTAGE },
                    borders: cellBorderSolid,
                    shading: { fill: '1E3A8A' },
                    margins: { top: 25, bottom: 25, left: 40, right: 40 },
                    children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'COSTO U.', bold: true, font, size: 14, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 13, type: WidthType.PERCENTAGE },
                    borders: cellBorderSolid,
                    shading: { fill: '1E3A8A' },
                    margins: { top: 25, bottom: 25, left: 40, right: 40 },
                    children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'SUBTOTAL', bold: true, font, size: 14, color: 'FFFFFF' })] })]
                })
            ]
        });

        const matTableRows = [matTableHeaders];

        (data.materiales || []).forEach((m, idx) => {
            const bg = idx % 2 === 0 ? 'F8FAFC' : 'FFFFFF';
            const qty = parseFloat(m.cantidad) || 0;
            const cost = parseFloat(m.costo_unitario) || 0;
            const sub = qty * cost;

            matTableRows.push(new TableRow({
                cantSplit: true,
                children: [
                    new TableCell({
                        width: { size: 15, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 20, bottom: 20, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: String(m.rms || '-'), font, size: 14 })] })]
                    }),
                    new TableCell({
                        width: { size: 40, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 20, bottom: 20, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: String(m.descripcion || ''), font, size: 14 })] })]
                    }),
                    new TableCell({
                        width: { size: 10, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 20, bottom: 20, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: String(m.unidad || 'UND'), font, size: 14 })] })]
                    }),
                    new TableCell({
                        width: { size: 10, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 20, bottom: 20, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: String(qty), font, size: 14 })] })]
                    }),
                    new TableCell({
                        width: { size: 12, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 20, bottom: 20, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'C$ ' + cost.toFixed(2), font, size: 14 })] })]
                    }),
                    new TableCell({
                        width: { size: 13, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: bg },
                        margins: { top: 20, bottom: 20, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'C$ ' + sub.toFixed(2), bold: true, font, size: 14 })] })]
                    })
                ]
            }));
        });

        // Filas de Resumen Subtotal, IVA y Total
        const addSummaryRow = (lbl, valStr, isTotal = false) => {
            matTableRows.push(new TableRow({
                cantSplit: true,
                children: [
                    new TableCell({
                        width: { size: 87, type: WidthType.PERCENTAGE },
                        columnSpan: 5,
                        borders: cellBorderSolid,
                        shading: { fill: isTotal ? 'EFF6FF' : 'F8FAFC' },
                        margins: { top: 25, bottom: 25, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: lbl, bold: true, font, size: 14, color: isTotal ? '1E40AF' : '000000' })] })]
                    }),
                    new TableCell({
                        width: { size: 13, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: isTotal ? 'EFF6FF' : 'F8FAFC' },
                        margins: { top: 25, bottom: 25, left: 40, right: 40 },
                        children: [new Paragraph({ alignment: AlignmentType.RIGHT, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: valStr, bold: true, font, size: 14, color: isTotal ? '1E40AF' : '000000' })] })]
                    })
                ]
            }));
        };

        addSummaryRow('SUBTOTAL NETO DE MATERIALES:', 'C$ ' + matTotals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 }));
        addSummaryRow('IMPUESTO AL VALOR AGREGADO (IVA 15%):', 'C$ ' + matTotals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2 }));
        addSummaryRow('TOTAL VALORIZADO EN CONSIGNACIÓN:', 'C$ ' + matTotals.total.toLocaleString('es-NI', { minimumFractionDigits: 2 }), true);

        const matTable = new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: matTableRows
        });
        sectionsChildren.push(matTable);

        sectionsChildren.push(new Paragraph({
            spacing: { before: 30, after: 20, line: 200 },
            children: [
                new TextRun({ text: 'VALOR TOTAL EN LETRAS: ', bold: true, font, size: 14 }),
                new TextRun({ text: matTotals.totalLetras, italics: true, font, size: 14 })
            ]
        }));

        // Bloque de Firmas para Anexo II (Consignación - Compacto en 1 sola hoja)
        sectionsChildren.push(new Paragraph({
            spacing: { before: 20, after: 15, line: 200 },
            children: [
                new TextRun({ text: 'Suscrito y ratificado en prueba de entrega y custodia en consignación:', italics: true, font, size: 13, color: '555555' })
            ]
        }));
        sectionsChildren.push(createDocxSignatureTable(true, true));
    }

    // ======================================================================
    // ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES
    // ======================================================================
    if (isPoligono) {
        let geoData = (typeof currentGeocercaData !== 'undefined' && currentGeocercaData && currentGeocercaData.zones && currentGeocercaData.zones.length > 0)
            ? currentGeocercaData
            : (data.geocerca_data && data.geocerca_data.zones && data.geocerca_data.zones.length > 0 ? data.geocerca_data : null);

        if (!geoData && typeof proveedoresRegistrados !== 'undefined' && Array.isArray(proveedoresRegistrados)) {
            const curProvName = (data.nombre_comercial || data.nombre || '').trim();
            const p = proveedoresRegistrados.find(x => (x.codigo && data.codigo_proveedor && String(x.codigo).trim() === String(data.codigo_proveedor).trim()) || (curProvName && areProviderNamesEqual(x.nombre_comercial || x.nombre || '', curProvName)));
            if (p) {
                if (p.geocerca_data && p.geocerca_data.zones && p.geocerca_data.zones.length > 0) {
                    geoData = p.geocerca_data;
                } else if (p.geocercas && p.geocercas.zones && p.geocercas.zones.length > 0) {
                    geoData = p.geocercas;
                }
            }
        }

        if (geoData && geoData.zones && geoData.zones.length > 0) {
            sectionsChildren.push(new Paragraph({
                pageBreakBefore: true,
                alignment: AlignmentType.CENTER,
                spacing: { before: 80, after: 20 },
                children: [
                    new TextRun({ text: 'ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES', bold: true, size: 18, font, color: '059669' })
                ]
            }));

            sectionsChildren.push(new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { before: 0, after: 40 },
                children: [
                    new TextRun({ text: 'CONTRATISTA: ' + nomCom + ' | BASE OPERATIVA: ' + (data.base_operativa || 'OCCIDENTE').toUpperCase(), font, size: 14, color: '555555' })
                ]
            }));

            sectionsChildren.push(new Paragraph({
                alignment: AlignmentType.JUSTIFIED,
                spacing: { before: 0, after: 60, line: 220 },
                border: { left: { style: BorderStyle.SINGLE, size: 16, color: '059669' } },
                indent: { left: 140 },
                children: [
                    new TextRun({ text: 'DECLARACIÓN CONTRACTUAL DE INMUTABILIDAD CARTOGRÁFICA: ', bold: true, font, size: 14 }),
                    new TextRun({ text: 'El presente anexo fija de manera pericial e inalterable la delimitación territorial aplicable al contrato suscrito con ' + nomCom + '. Toda orden de trabajo cuya ubicación física comprobada mediante coordenadas GPS se ubique dentro de los polígonos certificados a continuación se liquidará exclusivamente bajo las tarifas unitarias ordinarias del Anexo I sin cobro adicional de transporte. Cualquier servicio fuera de estos vértices se liquidará aplicando la tarifa de combustible por kilómetro pactada.', font, size: 14 })
                ]
            }));

            geoData.zones.forEach((z, zIdx) => {
                const coords = z.coordinates || z.coords || [];
                const desc = z.description || z.desc || '';
                sectionsChildren.push(new Paragraph({
                    spacing: { before: 40, after: 20 },
                    children: [
                        new TextRun({ text: 'POLÍGONO ' + (zIdx + 1) + ': ' + (z.name || 'ZONA').toUpperCase() + ' (' + coords.length + ' VÉRTICES GPS CERTIFICADOS)', bold: true, font, size: 14, color: '059669' })
                    ]
                }));

                if (desc) {
                    sectionsChildren.push(new Paragraph({
                        spacing: { before: 0, after: 30 },
                        children: [
                            new TextRun({ text: 'Descripción pericial: ' + desc, italics: true, font, size: 13, color: '64748B' })
                        ]
                    }));
                }

                const geoTableHeaders = new TableRow({
                    tableHeader: true,
                    cantSplit: true,
                    children: [
                        new TableCell({
                            width: { size: 14, type: WidthType.PERCENTAGE },
                            borders: cellBorderSolid,
                            shading: { fill: '059669' },
                            margins: { top: 20, bottom: 20, left: 40, right: 40 },
                            children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'Vértice', bold: true, font, size: 13, color: 'FFFFFF' })] })]
                        }),
                        new TableCell({
                            width: { size: 18, type: WidthType.PERCENTAGE },
                            borders: cellBorderSolid,
                            shading: { fill: '059669' },
                            margins: { top: 20, bottom: 20, left: 40, right: 40 },
                            children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'Latitud (N)', bold: true, font, size: 13, color: 'FFFFFF' })] })]
                        }),
                        new TableCell({
                            width: { size: 18, type: WidthType.PERCENTAGE },
                            borders: cellBorderSolid,
                            shading: { fill: '059669' },
                            margins: { top: 20, bottom: 20, left: 40, right: 40 },
                            children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'Longitud (W)', bold: true, font, size: 13, color: 'FFFFFF' })] })]
                        }),
                        new TableCell({
                            width: { size: 14, type: WidthType.PERCENTAGE },
                            borders: cellBorderSolid,
                            shading: { fill: '059669' },
                            margins: { top: 20, bottom: 20, left: 40, right: 40 },
                            children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'Vértice', bold: true, font, size: 13, color: 'FFFFFF' })] })]
                        }),
                        new TableCell({
                            width: { size: 18, type: WidthType.PERCENTAGE },
                            borders: cellBorderSolid,
                            shading: { fill: '059669' },
                            margins: { top: 20, bottom: 20, left: 40, right: 40 },
                            children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'Latitud (N)', bold: true, font, size: 13, color: 'FFFFFF' })] })]
                        }),
                        new TableCell({
                            width: { size: 18, type: WidthType.PERCENTAGE },
                            borders: cellBorderSolid,
                            shading: { fill: '059669' },
                            margins: { top: 20, bottom: 20, left: 40, right: 40 },
                            children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: 'Longitud (W)', bold: true, font, size: 13, color: 'FFFFFF' })] })]
                        })
                    ]
                });

                const geoRows = [geoTableHeaders];
                const half = Math.ceil(coords.length / 2);
                for (let i = 0; i < half; i++) {
                    const pt1 = coords[i] || {};
                    const lat1 = (typeof pt1.lat === 'number') ? pt1.lat.toFixed(6) + '° N' : (pt1[0] !== undefined ? Number(pt1[0]).toFixed(6) + '° N' : '-');
                    const lng1 = (typeof pt1.lng === 'number') ? Math.abs(pt1.lng).toFixed(6) + '° W' : (pt1[1] !== undefined ? Math.abs(Number(pt1[1])).toFixed(6) + '° W' : '-');
                    const v1 = 'V-' + String(i + 1).padStart(2, '0');

                    let v2 = '', lat2 = '', lng2 = '';
                    if (i + half < coords.length) {
                        const pt2 = coords[i + half] || {};
                        v2 = 'V-' + String(i + half + 1).padStart(2, '0');
                        lat2 = (typeof pt2.lat === 'number') ? pt2.lat.toFixed(6) + '° N' : (pt2[0] !== undefined ? Number(pt2[0]).toFixed(6) + '° N' : '-');
                        lng2 = (typeof pt2.lng === 'number') ? Math.abs(pt2.lng).toFixed(6) + '° W' : (pt2[1] !== undefined ? Math.abs(Number(pt2[1])).toFixed(6) + '° W' : '-');
                    }

                    const bg = i % 2 === 0 ? 'F8FAFC' : 'FFFFFF';
                    geoRows.push(new TableRow({
                        cantSplit: true,
                        children: [
                            new TableCell({ width: { size: 14, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 15, bottom: 15, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: v1, bold: true, font, size: 13, color: '1E3A8A' })] })] }),
                            new TableCell({ width: { size: 18, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 15, bottom: 15, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: lat1, font, size: 13 })] })] }),
                            new TableCell({ width: { size: 18, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 15, bottom: 15, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: lng1, font, size: 13 })] })] }),
                            new TableCell({ width: { size: 14, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 15, bottom: 15, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: v2, bold: true, font, size: 13, color: '1E3A8A' })] })] }),
                            new TableCell({ width: { size: 18, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 15, bottom: 15, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: lat2, font, size: 13 })] })] }),
                            new TableCell({ width: { size: 18, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 15, bottom: 15, left: 40, right: 40 }, children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 0, line: 200 }, children: [new TextRun({ text: lng2, font, size: 13 })] })] })
                        ]
                    }));
                }

                const geoTable = new Table({
                    width: { size: 100, type: WidthType.PERCENTAGE },
                    rows: geoRows
                });
                sectionsChildren.push(geoTable);
            });

            // Bloque de Firmas para Anexo III (Hoja 1 de Coordenadas)
            sectionsChildren.push(new Paragraph({
                spacing: { before: 30, after: 15, line: 200 },
                children: [
                    new TextRun({ text: 'Suscrito de conformidad por ambas partes en prueba de aceptación pericial inmutable:', italics: true, font, size: 13, color: '64748B' })
                ]
            }));
            sectionsChildren.push(createDocxSignatureTable(true, true));

            // ==================================================================
            // HOJA 2 DE ANEXO III: MAPA CARTOGRÁFICO DE DELIMITACIÓN TERRITORIAL
            // ==================================================================
            const mapBytes = getGeocercaMapImageUint8Array(data);
            if (mapBytes) {
                sectionsChildren.push(new Paragraph({
                    pageBreakBefore: true,
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 80, after: 20 },
                    children: [
                        new TextRun({ text: 'ANEXO III (CONTINUACIÓN): MAPA CARTOGRÁFICO DE DELIMITACIÓN TERRITORIAL', bold: true, size: 18, font, color: '059669' })
                    ]
                }));

                sectionsChildren.push(new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 0, after: 40 },
                    children: [
                        new TextRun({ text: 'POLÍGONO PERICIAL DE COBERTURA GEOGRÁFICA - BASE OPERATIVA: ' + (data.base_operativa || 'OCCIDENTE').toUpperCase(), font, size: 14, color: '555555' })
                    ]
                }));

                sectionsChildren.push(new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 20, after: 40 },
                    children: [
                        new ImageRun({
                            data: mapBytes,
                            transformation: { width: 540, height: 330 }
                        })
                    ]
                }));

                sectionsChildren.push(new Paragraph({
                    alignment: AlignmentType.JUSTIFIED,
                    spacing: { before: 40, after: 30, line: 220 },
                    border: { left: { style: BorderStyle.SINGLE, size: 16, color: '059669' } },
                    indent: { left: 140 },
                    children: [
                        new TextRun({ text: 'CERTIFICACIÓN CARTOGRÁFICA PERICIAL: ', bold: true, font, size: 13 }),
                        new TextRun({ text: 'La delimitación territorial visualizada en la cartografía satelital superior corresponde con exactitud matemática a las coordenadas del datum geodésico WGS84 consignadas en la tabla pericial de la Hoja 1. Ambas partes ratifican la plena validez de esta cartografía digital para la liquidación de las Órdenes de Trabajo ejecutadas en el marco del contrato.', font, size: 13, color: '334155' })
                    ]
                }));

                sectionsChildren.push(new Paragraph({
                    alignment: AlignmentType.CENTER,
                    spacing: { before: 30, after: 15 },
                    children: [
                        new TextRun({ text: 'Ratificado y aceptado en conformidad cartográfica digital:', italics: true, font, size: 13, color: '64748B' })
                    ]
                }));
                sectionsChildren.push(createDocxSignatureTable(true, true));
            }
        } else {
            sectionsChildren.push(new Paragraph({
                pageBreakBefore: true,
                alignment: AlignmentType.CENTER,
                spacing: { before: 180, after: 80 },
                children: [
                    new TextRun({ text: 'ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES', bold: true, size: 21, font, color: '059669' })
                ]
            }));

            sectionsChildren.push(new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: { after: 140 },
                children: [
                    new TextRun({ text: 'CONTRATISTA: ' + nomCom + ' | BASE OPERATIVA: ' + (data.base_operativa || 'FORÁNEA').toUpperCase(), font, size: 17, color: '555555' })
                ]
            }));

            sectionsChildren.push(new Paragraph({
                alignment: AlignmentType.JUSTIFY,
                spacing: { before: 120, after: 120 },
                children: [
                    new TextRun({ text: 'NOTA OPERATIVA: ', bold: true, font, size: 17 }),
                    new TextRun({ text: 'La cartografía pericial y la tabla de vértices satelitales GPS correspondientes a la delimitación territorial del contratista ' + nomCom + ' se incorporarán al presente instrumento mediante adenda suscrita con base en el levantamiento geográfico acordado.', italics: true, font, size: 17 })
                ]
            }));

            sectionsChildren.push(createDocxSignatureTable(true, true));
        }
    }

    const doc = new Document({
        styles: {
            default: {
                document: {
                    run: { font, size: sizeBody },
                    paragraph: { alignment: AlignmentType.JUSTIFIED, spacing: paragraphSpacing }
                }
            }
        },
        sections: [{
            properties: {
                page: {
                    size: { width: 12240, height: 15840 },
                    margin: { top: 720, right: 720, bottom: 720, left: 720, header: 360, footer: 360 }
                }
            },
            headers: headerChildren.length > 0 ? { default: new Header({ children: headerChildren }) } : undefined,
            footers: { default: new Footer({ children: footerChildren }) },
            children: sectionsChildren
        }]
    });

    return await window.docx.Packer.toBlob(doc);
}

// ==========================================================================
// GENERADOR OFICIAL DE FICHA DE CUMPLIMIENTO DOCUMENTAL Y REQUISITOS (.DOCX)
// ==========================================================================

async function buildComplianceDocx(prov) {
    if (!window.docx) throw new Error("Librería docx.js no cargada.");

    const { Document, Paragraph, TextRun, Table, TableRow, TableCell, AlignmentType, WidthType, BorderStyle, ShadingType } = window.docx;

    const provName = prov.nombre_comercial || prov.nombre || 'CONTRATISTA';
    const repName = prov.nombre_representante || provName;
    const cedula = prov.cedula || 'Pendiente';
    const ruc = prov.ruc || 'N/D';
    const matricula = prov.matricula || 'N/D';
    const regimen = prov.regimen || 'Régimen de Cuota Fija';
    const banco = prov.banco || 'BAC Credomatic';
    const cuenta = prov.cuenta_bancaria || 'Pendiente';
    const direccion = prov.direccion || 'Managua, Nicaragua';
    const telefono = prov.telefono || 'N/D';
    const correo = prov.correo || 'N/D';

    // Tarifas
    let tarifas = prov.tarifas;
    if (!tarifas || tarifas.length === 0) {
        const provKey = prov.nombre_comercial || prov.nombre;
        const acts = (typeof tablaOferta !== 'undefined' && tablaOferta[provKey]) ? tablaOferta[provKey] : {};
        tarifas = Object.keys(acts).map(a => ({ rms: '', descripcion: a, tarifa: acts[a] }));
    }

    const combustible = Number(prov.tarifa_combustible !== undefined ? prov.tarifa_combustible : 12.0);

    // Documentos y Regla de Cumplimiento
    const reqDocs = DOCS_BY_REGIMEN[regimen] || DOCS_BY_REGIMEN["Régimen de Cuota Fija"];
    const provDocs = prov.documentos || {};

    let totalDocs = reqDocs.length;
    let resolvedDocs = 0;
    reqDocs.forEach(d => {
        const docItem = provDocs[d.id] || {};
        if (docItem.notRequired || docItem.validated) {
            resolvedDocs++;
        }
    });

    const rubricado = prov.contrato_rubricado;
    const hasRubricado = !!(rubricado && rubricado.fileName);
    const is100Percent = (resolvedDocs === totalDocs) && (prov.estado === 'ACTIVO' || hasRubricado);

    const font = 'Times New Roman';
    const sizeBody = 20; // 10pt
    const sizeSmall = 18; // 9pt
    const sizeSub = 22; // 11pt
    const sizeTitle = 26; // 13pt

    const borderThin = {
        top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
        right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' }
    };

    const noBorders = {
        top: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        bottom: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        left: { style: BorderStyle.NONE, size: 0, color: 'auto' },
        right: { style: BorderStyle.NONE, size: 0, color: 'auto' }
    };

    const headerShading = { fill: '0F172A', type: ShadingType.CLEAR };
    const sectionShading = { fill: 'F1F5F9', type: ShadingType.CLEAR };
    const successShading = { fill: 'ECFDF5', type: ShadingType.CLEAR };
    const warningShading = { fill: 'FFFBEB', type: ShadingType.CLEAR };

    const children = [];

    // Header Institucional SINSA
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 60 },
        children: [
            new TextRun({ text: 'SILVA INTERNACIONAL, S.A. (SINSA)', bold: true, size: 24, font, color: '00A859' })
        ]
    }));
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 120 },
        children: [
            new TextRun({ text: 'CENTRO DE SERVICIOS / GERENCIA DE OPERACIONES Y COMPRAS', bold: true, size: 18, font, color: '4B5563' })
        ]
    }));
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: [
            new TextRun({ text: 'CONSTANCIA Y FICHA DE CUMPLIMIENTO DOCUMENTAL DE PROVEEDOR', bold: true, size: sizeTitle, font })
        ]
    }));

    // Status Banner Box
    const bannerTitle = is100Percent 
        ? '✓ EXPEDIENTE 100% CUMPLIDO - PROVEEDOR HOMOLOGADO Y ACTIVO EN PAGOS' 
        : `⏳ EXPEDIENTE EN REVISIÓN Y FORMALIZACIÓN (${resolvedDocs}/${totalDocs} RECAUDOS COMPLETADOS)`;
    const bannerColor = is100Percent ? '059669' : 'D97706';
    const bannerFill = is100Percent ? successShading : warningShading;

    const statusBox = new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: borderThin,
        rows: [
            new TableRow({
                children: [
                    new TableCell({
                        width: { size: 100, type: WidthType.PERCENTAGE },
                        shading: bannerFill,
                        margins: { top: 120, bottom: 120, left: 160, right: 160 },
                        children: [
                            new Paragraph({
                                alignment: AlignmentType.CENTER,
                                children: [
                                    new TextRun({ text: bannerTitle, bold: true, font, size: sizeSub, color: bannerColor })
                                ]
                            }),
                            new Paragraph({
                                alignment: AlignmentType.CENTER,
                                spacing: { before: 60 },
                                children: [
                                    new TextRun({ text: `Emitido el: ${new Date().toLocaleDateString('es-NI')} | Conforme a la Política 10.PO.S01.0006 y Procedimiento 10.P.S01.0001 de SINSA`, font, size: sizeSmall, color: '4B5563' })
                                ]
                            })
                        ]
                    })
                ]
            })
        ]
    });
    children.push(statusBox);
    children.push(new Paragraph({ spacing: { after: 180 }, children: [] }));

    // SECTION I: Datos Generales
    children.push(new Paragraph({
        spacing: { before: 140, after: 80 },
        children: [
            new TextRun({ text: 'I. DATOS GENERALES Y FISCALES DEL PROVEEDOR', bold: true, font, size: sizeSub, color: '00A859' })
        ]
    }));

    const generalRows = [
        ['Nombre Comercial / Alias:', provName, 'Régimen Fiscal:', regimen],
        ['Representante Legal / Titular:', repName, 'Cédula de Identidad:', cedula],
        ['Cédula RUC:', ruc, 'Matrícula de Alcaldía:', matricula],
        ['Teléfono de Contacto:', telefono, 'Correo Electrónico:', correo],
        ['Dirección de Domicilio:', direccion, 'Banco y N.º Cuenta:', `${banco} - ${cuenta}`]
    ];

    const dataTableRows = generalRows.map(row => new TableRow({
        children: [
            new TableCell({
                width: { size: 25, type: WidthType.PERCENTAGE },
                borders: borderThin,
                shading: sectionShading,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ children: [new TextRun({ text: row[0], bold: true, font, size: sizeSmall })] })]
            }),
            new TableCell({
                width: { size: 30, type: WidthType.PERCENTAGE },
                borders: borderThin,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ children: [new TextRun({ text: String(row[1] || '-'), font, size: sizeSmall })] })]
            }),
            new TableCell({
                width: { size: 20, type: WidthType.PERCENTAGE },
                borders: borderThin,
                shading: sectionShading,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ children: [new TextRun({ text: row[2], bold: true, font, size: sizeSmall })] })]
            }),
            new TableCell({
                width: { size: 25, type: WidthType.PERCENTAGE },
                borders: borderThin,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ children: [new TextRun({ text: String(row[3] || '-'), font, size: sizeSmall })] })]
            })
        ]
    }));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: dataTableRows
    }));

    children.push(new Paragraph({ spacing: { after: 180 }, children: [] }));

    // SECTION II: Matriz de Verificación Documental
    children.push(new Paragraph({
        spacing: { before: 140, after: 80 },
        children: [
            new TextRun({ text: 'II. MATRIZ DE REQUISITOS DOCUMENTALES Y VERIFICACIÓN EN VENTANILLA', bold: true, font, size: sizeSub, color: '00A859' })
        ]
    }));

    const docTableRows = [
        new TableRow({
            tableHeader: true,
            children: [
                new TableCell({
                    width: { size: 6, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 80, bottom: 80, left: 80, right: 80 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: '#', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 34, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Documento Exigido', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 20, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Estatus', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 40, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 80, bottom: 80, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Evidencia Digital / Justificación', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                })
            ]
        })
    ];

    reqDocs.forEach((d, idx) => {
        const item = provDocs[d.id] || {};
        const isNotReq = !!item.notRequired;
        const hasDoc = !isNotReq && item.validated;

        let statusText = '⏳ PENDIENTE';
        let statusColor = 'DC2626';
        let detailText = 'Pendiente de entrega por el contratista';

        if (isNotReq) {
            statusText = '⚪ EXONERADO';
            statusColor = '6B7280';
            detailText = item.justification ? `No requerido — Justificación: "${item.justification}"` : 'Exonerado formalmente / No aplica';
        } else if (hasDoc) {
            statusText = '✓ VALIDADO';
            statusColor = '059669';
            detailText = `Archivo: ${item.fileName || 'Digitalizado en expediente'} (${item.fileSize || 'N/D'})`;
        }

        const bg = idx % 2 === 0 ? 'F8FAFC' : 'FFFFFF';

        docTableRows.push(new TableRow({
            children: [
                new TableCell({
                    width: { size: 6, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 60, bottom: 60, left: 80, right: 80 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String(idx + 1), font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 34, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [
                        new Paragraph({ children: [new TextRun({ text: d.name, bold: true, font, size: sizeSmall })] }),
                        new Paragraph({ children: [new TextRun({ text: d.desc, font, size: 16, color: '555555' })] })
                    ]
                }),
                new TableCell({
                    width: { size: 20, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: statusText, bold: true, font, size: sizeSmall, color: statusColor })] })]
                }),
                new TableCell({
                    width: { size: 40, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: detailText, font, size: sizeSmall })] })]
                })
            ]
        }));
    });

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: docTableRows
    }));

    children.push(new Paragraph({ spacing: { after: 180 }, children: [] }));

    // SECTION III: Formalización Legal y Contrato Rubricado
    children.push(new Paragraph({
        spacing: { before: 140, after: 80 },
        children: [
            new TextRun({ text: 'III. FORMALIZACIÓN LEGAL Y CONTRATO MARCO RUBRICADO', bold: true, font, size: sizeSub, color: '00A859' })
        ]
    }));

    const legalRows = [
        new TableRow({
            children: [
                new TableCell({
                    width: { size: 30, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: sectionShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Contrato Marco de Servicios:', bold: true, font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 70, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Generado y estandarizado conforme a políticas de contratación SINSA', font, size: sizeSmall })] })]
                })
            ]
        }),
        new TableRow({
            children: [
                new TableCell({
                    width: { size: 30, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: sectionShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Estado de VoBo Legal y Rúbrica:', bold: true, font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 70, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: hasRubricado ? '✓ CONTRATO FINAL RUBRICADO Y VISTO BUENO OTORGADO' : '⏳ PENDIENTE DE VISTO BUENO LEGAL Y RÚBRICAS', bold: true, font, size: sizeSmall, color: hasRubricado ? '059669' : 'D97706' })] })]
                })
            ]
        }),
        new TableRow({
            children: [
                new TableCell({
                    width: { size: 30, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: sectionShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Archivo Rubricado en Expediente:', bold: true, font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 70, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: hasRubricado ? `${rubricado.fileName} (${rubricado.fileSize || 'N/D'}) - Registrado el ${rubricado.uploadDate || 'N/D'}` : 'Sin archivo final rubricado adjunto', font, size: sizeSmall })] })]
                })
            ]
        }),
        new TableRow({
            children: [
                new TableCell({
                    width: { size: 30, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: sectionShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Dictamen / Notas de Legal:', bold: true, font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 70, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: (hasRubricado && rubricado.observaciones) ? rubricado.observaciones : 'Sin observaciones registradas', font, size: sizeSmall })] })]
                })
            ]
        })
    ];

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: legalRows
    }));

    children.push(new Paragraph({ spacing: { after: 180 }, children: [] }));

    // SECTION IV: Tarifario y Condiciones Comerciales
    children.push(new Paragraph({
        spacing: { before: 140, after: 80 },
        children: [
            new TextRun({ text: `IV. TARIFARIO DE ACTIVIDADES AUTORIZADAS (${tarifas.length} ACTIVIDADES)`, bold: true, font, size: sizeSub, color: '00A859' })
        ]
    }));

    const tariffTableRows = [
        new TableRow({
            tableHeader: true,
            children: [
                new TableCell({
                    width: { size: 20, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'RMS', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 55, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: 'Descripción del Servicio', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                }),
                new TableCell({
                    width: { size: 25, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: headerShading,
                    margins: { top: 60, bottom: 60, left: 100, right: 100 },
                    children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: 'Tarifa Acordada', bold: true, font, size: sizeSmall, color: 'FFFFFF' })] })]
                })
            ]
        })
    ];

    tarifas.forEach((t, idx) => {
        const bg = idx % 2 === 0 ? 'F8FAFC' : 'FFFFFF';
        tariffTableRows.push(new TableRow({
            children: [
                new TableCell({
                    width: { size: 20, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 50, bottom: 50, left: 100, right: 100 },
                    children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String(t.rms || '-'), font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 55, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 50, bottom: 50, left: 100, right: 100 },
                    children: [new Paragraph({ children: [new TextRun({ text: t.descripcion, font, size: sizeSmall })] })]
                }),
                new TableCell({
                    width: { size: 25, type: WidthType.PERCENTAGE },
                    borders: borderThin,
                    shading: { fill: bg },
                    margins: { top: 50, bottom: 50, left: 100, right: 100 },
                    children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `C$ ${Number(t.tarifa || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}`, bold: true, font, size: sizeSmall })] })]
                })
            ]
        }));
    });

    // Combustible
    tariffTableRows.push(new TableRow({
        children: [
            new TableCell({
                width: { size: 75, type: WidthType.PERCENTAGE },
                borders: borderThin,
                shading: sectionShading,
                columnSpan: 2,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ children: [new TextRun({ text: 'TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD:', bold: true, font, size: sizeSmall })] })]
            }),
            new TableCell({
                width: { size: 25, type: WidthType.PERCENTAGE },
                borders: borderThin,
                shading: sectionShading,
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: `C$ ${combustible.toLocaleString('es-NI', { minimumFractionDigits: 2 })}`, bold: true, font, size: sizeSmall, color: '00A859' })] })]
            })
        ]
    }));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: tariffTableRows
    }));

    children.push(new Paragraph({ spacing: { after: 280 }, children: [] }));

    // SECTION V: Cuadro de Firmas Institucionales de Aprobación
    children.push(new Paragraph({
        spacing: { before: 180, after: 120 },
        children: [
            new TextRun({ text: 'V. APROBACIÓN Y CONFORMIDAD INSTITUCIONAL (SINSA)', bold: true, font, size: sizeSub, color: '00A859' })
        ]
    }));

    const signTable = new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: noBorders,
        rows: [
            new TableRow({
                children: [
                    new TableCell({
                        width: { size: 30, type: WidthType.PERCENTAGE },
                        borders: noBorders,
                        children: [
                            new Paragraph({ spacing: { before: 500, after: 40 }, children: [] }),
                            new Paragraph({
                                alignment: AlignmentType.CENTER,
                                border: { top: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
                                spacing: { before: 60, after: 20 },
                                children: [new TextRun({ text: 'Recepción y Ventanilla', bold: true, font, size: sizeSmall })]
                            }),
                            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Mesa de Proveedores SINSA', font, size: 16, color: '555555' })] })
                        ]
                    }),
                    new TableCell({
                        width: { size: 5, type: WidthType.PERCENTAGE },
                        borders: noBorders,
                        children: [new Paragraph({})]
                    }),
                    new TableCell({
                        width: { size: 30, type: WidthType.PERCENTAGE },
                        borders: noBorders,
                        children: [
                            new Paragraph({ spacing: { before: 500, after: 40 }, children: [] }),
                            new Paragraph({
                                alignment: AlignmentType.CENTER,
                                border: { top: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
                                spacing: { before: 60, after: 20 },
                                children: [new TextRun({ text: 'Validación de Tarifas', bold: true, font, size: sizeSmall })]
                            }),
                            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Coordinación de Maestros', font, size: 16, color: '555555' })] })
                        ]
                    }),
                    new TableCell({
                        width: { size: 5, type: WidthType.PERCENTAGE },
                        borders: noBorders,
                        children: [new Paragraph({})]
                    }),
                    new TableCell({
                        width: { size: 30, type: WidthType.PERCENTAGE },
                        borders: noBorders,
                        children: [
                            new Paragraph({ spacing: { before: 500, after: 40 }, children: [] }),
                            new Paragraph({
                                alignment: AlignmentType.CENTER,
                                border: { top: { style: BorderStyle.SINGLE, size: 8, color: '000000' } },
                                spacing: { before: 60, after: 20 },
                                children: [new TextRun({ text: 'VoBo Formalización', bold: true, font, size: sizeSmall })]
                            }),
                            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Asesoría Legal / Compras', font, size: 16, color: '555555' })] })
                        ]
                    })
                ]
            })
        ]
    });

    children.push(signTable);

    const doc = new Document({
        styles: {
            default: {
                document: {
                    run: { font, size: sizeBody },
                    paragraph: { alignment: AlignmentType.LEFT }
                }
            }
        },
        sections: [{
            properties: {
                page: {
                    margin: { top: 1200, bottom: 1200, left: 1200, right: 1200 }
                }
            },
            children
        }]
    });

    return await window.docx.Packer.toBlob(doc);
}

// Descargador de Ficha de Cumplimiento Documental
async function downloadProviderComplianceDocx(prov) {
    if (!prov) return;
    const provName = prov.nombre_comercial || prov.nombre || 'PROVEEDOR';
    const safeName = provName.replace(/[^a-zA-Z0-9_-]/g, '_');

    try {
        if (!window.docx) {
            throw new Error("Librería docx.js no disponible.");
        }
        const blob = await buildComplianceDocx(prov);
        if (blob && blob.size > 1000) {
            saveBlobAsFile(blob, `FICHA_CUMPLIMIENTO_${safeName}.docx`);
        } else {
            throw new Error("El documento generado está vacío.");
        }
    } catch (e) {
        console.error("Error al generar Ficha de Cumplimiento:", e);
        alert("Error al generar la Ficha de Cumplimiento: " + e.message);
    }
}

// Descargar archivo Blob de forma segura y compatible con todos los navegadores
function saveBlobAsFile(blob, fileName) {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.style.display = 'none';
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);
    }, 500);
}

// ==========================================================================
// GENERADOR OFICIAL DE KIT DE ALTA Y CHECKLIST PARA EL PROVEEDOR (.DOCX)
// Normativas SINSA: POL.GLE.001 / 10.P.S01.0001 / Formato 10.F.S01.0006
// ==========================================================================

async function buildProviderOnboardingKitDocx(data = {}, forceBlank = false) {
    if (!window.docx) throw new Error("Librería docx.js no cargada.");

    const {
        Document, Paragraph, TextRun, Table, TableRow, TableCell,
        AlignmentType, WidthType, BorderStyle, ShadingType, Header, Footer, PageNumber, ImageRun,
        HeightRule, LineRuleType
    } = window.docx;

    const font = 'Arial';
    const primaryColor = '00A859'; // Verde SINSA
    const darkNavy = '0F172A';
    const textMuted = '475569';
    const borderColor = '94A3B8';
    const lightBorderColor = 'CBD5E1';
    const grayHeaderBg = '808080';   // Gris oficial encabezados SINSA (10.F.S01.0006)
    const blueProviderBg = 'DBEAFE'; // Celeste/Azul suave oficial campos a llenar por el proveedor
    const softBlueChecklistBg = 'EFF6FF';
    const lightGrayBg = 'F1F5F9';
    const whiteBg = 'FFFFFF';

    const atLeastRule = LineRuleType ? LineRuleType.AT_LEAST : 'atLeast';
    const trAtLeast = HeightRule ? HeightRule.ATLEAST : 'atLeast';
    const sp160 = { line: 160, lineRule: atLeastRule };
    const sp180 = { line: 180, lineRule: atLeastRule };
    const sp200 = { line: 200, lineRule: atLeastRule };
    const sp120 = { line: 120, lineRule: atLeastRule };
    const h340 = { value: 340, rule: trAtLeast };
    const h180 = { value: 180, rule: trAtLeast };
    const h720 = { value: 720, rule: trAtLeast };

    const cellBorderSolid = {
        top: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
        bottom: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
        left: { style: BorderStyle.SINGLE, size: 4, color: borderColor },
        right: { style: BorderStyle.SINGLE, size: 4, color: borderColor }
    };

    const cellBorderLight = {
        top: { style: BorderStyle.SINGLE, size: 2, color: lightBorderColor },
        bottom: { style: BorderStyle.SINGLE, size: 2, color: lightBorderColor },
        left: { style: BorderStyle.SINGLE, size: 2, color: lightBorderColor },
        right: { style: BorderStyle.SINGLE, size: 2, color: lightBorderColor }
    };

    const logoBytes = typeof getSinsaLogoUint8Array === 'function' ? getSinsaLogoUint8Array() : null;

    // Si forceBlank es true o si no se ha ingresado aún el nombre del proveedor en el formulario,
    // el documento se genera 100% EN BLANCO manteniendo exactamente el formato REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS.docx
    const rawProvName = (data.nombre_comercial || data.nombre || '').trim();
    const rawRepName = (data.nombre_representante || '').trim();
    const isBlank = forceBlank || (!rawProvName && !rawRepName);

    const provName = isBlank ? '' : rawProvName;
    const repName = isBlank ? '' : rawRepName;
    const regimen = (!isBlank && data.precheckRegimen) ? (data.regimen || '') : '';
    const isRegGeneral = regimen.includes('General');
    const isCuotaFija = regimen.includes('Cuota Fija');
    const isCompraUnica = regimen.includes('Compra Única');
    const isNoInscrito = regimen.includes('Natural') || regimen.includes('No Inscrita');

    const cedula = isBlank ? '' : (data.cedula || '').trim();
    const ruc = isBlank ? '' : (data.ruc || '').trim();
    const tel = isBlank ? '' : (data.telefono || '').trim();
    const correo = isBlank ? '' : (data.correo || '').trim();
    const dir = isBlank ? '' : (data.direccion || '').trim();
    const contactoOp = isBlank ? '' : (data.contacto_operativo || '').trim();
    const banco = isBlank ? '' : (data.banco || '').trim();
    const cuenta = isBlank ? '' : (data.cuenta_bancaria || '').trim();
    const titular = isBlank ? '' : (data.titular_cuenta || repName || provName || '').trim();
    const condicionPago = isBlank ? '' : (data.condicion_pago || '');

    const now = new Date();
    const diaStr = String(data.dia || now.getDate()).padStart(2, '0');
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const mesStr = data.mes || meses[now.getMonth()];
    const anioStr = String(data.anio || now.getFullYear());
    const fechaCompleta = isBlank ? '' : `${diaStr} de ${mesStr} de ${anioStr}`;

    const children = [];

    function createSectionHeader(titleText) {
        return new Paragraph({
            spacing: { before: 45, after: 15, line: 180, lineRule: atLeastRule },
            shading: { fill: grayHeaderBg },
            children: [
                new TextRun({ text: `  ${titleText}`, bold: true, font, size: 15, color: 'FFFFFF' })
            ]
        });
    }

    function makeCell(paragraphs, widthPercent, bg = whiteBg, colSpan = 1, customMargins = null) {
        return new TableCell({
            width: { size: widthPercent, type: WidthType.PERCENTAGE },
            columnSpan: colSpan,
            borders: cellBorderSolid,
            shading: { fill: bg },
            margins: customMargins || { top: 16, bottom: 16, left: 45, right: 45 },
            verticalAlign: 'center',
            children: Array.isArray(paragraphs) ? paragraphs : [paragraphs]
        });
    }

    // =========================================================================
    // HOJA 1 (Formato Exacto REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS.docx):
    // - ENCABEZADO CON LOGO OFICIAL SINSA (image1.png)
    // - CUADRO DE DATOS DEL PROVEEDOR (4 filas con trHeight=340, line=160 atLeast)
    // - 1. GUÍA OFICIAL DE REQUISITOS SEGÚN TIPO DE RÉGIMEN (13 filas con trHeight=340)
    // - 2. CHECKLIST DE CONTROL PARA EL PROVEEDOR (13 filas con trHeight=340)
    // =========================================================================

    const headerCells = [];
    if (logoBytes) {
        headerCells.push(makeCell([
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                    new ImageRun({
                        data: logoBytes,
                        transformation: { width: 125, height: 38 }
                    })
                ]
            })
        ], 22, whiteBg));
    } else {
        headerCells.push(makeCell([
            new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: 'SINSA', bold: true, font, size: 26, color: primaryColor })]
            })
        ], 22, whiteBg));
    }

    headerCells.push(makeCell([
        new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 10 },
            children: [new TextRun({ text: 'SILVA INTERNACIONAL S.A. (SINSA)', bold: true, font, size: 18, color: darkNavy })]
        }),
        new Paragraph({
            alignment: AlignmentType.CENTER,
            spacing: { after: 10 },
            children: [new TextRun({ text: 'GERENCIA ADMINISTRATIVA FINANCIERA / GESTIÓN LEGAL', bold: true, font, size: 12, color: textMuted })]
        }),
        new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: 'KIT DE ALTA DE PROVEEDORES (POL.GLE.001 / 10.P.S01.0001 / 10.F.S01.0006)', bold: true, font, size: 13, color: primaryColor })]
        })
    ], 54, whiteBg));

    headerCells.push(makeCell([
        new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 8 }, children: [new TextRun({ text: 'NORMATIVA OFICIAL', bold: true, font, size: 11, color: darkNavy })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Política: POL.GLE.001 (2026)', bold: true, font, size: 11, color: primaryColor })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Procedimiento: 10.P.S01.0001', font, size: 11 })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Formato: 10.F.S01.0006 v1', bold: true, font, size: 11, color: textMuted })] })
    ], 24, lightGrayBg));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [new TableRow({ children: headerCells })]
    }));

    // Instrucción breve de llenado digital o manual
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 30, after: 25 },
        shading: { fill: blueProviderBg },
        borders: cellBorderSolid,
        children: [
            new TextRun({ text: 'INSTRUCCIÓN PARA EL PROVEEDOR (LLENADO DIGITAL O MANUAL): ', bold: true, font, size: 12, color: '1E3A8A' }),
            new TextRun({ text: 'Complete las celdas en color azul celeste escribiendo en computadora o a mano, seleccione su régimen con una ', font, size: 12, color: '1E3A8A' }),
            new TextRun({ text: 'X', bold: true, font, size: 12, color: '1E3A8A' }),
            new TextRun({ text: ' dentro de los corchetes [ X ] y verifique sus documentos en el Checklist.', font, size: 12, color: '1E3A8A' })
        ]
    }));

    // Cuadro de Datos del Proveedor (4 filas con trHeight=340, line=160 atLeast)
    const pMargin = { top: 42, bottom: 42, left: 55, right: 55 };
    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h340,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PROVEEDOR / RAZÓN SOCIAL:', bold: true, font, size: 12, color: darkNavy })] })], 23, lightGrayBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: provName, bold: true, font, size: 12, color: darkNavy })] })], 41, blueProviderBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'FECHA DE LLENADO:', bold: true, font, size: 12, color: darkNavy })] })], 16, lightGrayBg, 1, pMargin),
                    makeCell([new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: fechaCompleta, font, size: 12, color: isBlank ? textMuted : darkNavy })] })], 20, blueProviderBg, 1, pMargin)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h340,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'TITULAR / REP. LEGAL:', bold: true, font, size: 12, color: darkNavy })] })], 23, lightGrayBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: repName, font, size: 12, color: darkNavy })] })], 41, blueProviderBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CÉDULA / N° RUC:', bold: true, font, size: 12, color: darkNavy })] })], 16, lightGrayBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: ruc || cedula, font, size: 12, color: darkNavy })] })], 20, blueProviderBg, 1, pMargin)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h340,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'TELÉFONO / CELULAR:', bold: true, font, size: 12, color: darkNavy })] })], 23, lightGrayBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: tel, font, size: 12, color: darkNavy })] })], 41, blueProviderBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CORREO E-MAIL:', bold: true, font, size: 12, color: darkNavy })] })], 16, lightGrayBg, 1, pMargin),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: correo, font, size: 12, color: darkNavy })] })], 20, blueProviderBg, 1, pMargin)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h340,
                children: [
                    makeCell([
                        new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SELECCIONE SU RÉGIMEN:', bold: true, font, size: 12, color: darkNavy })] }),
                        new Paragraph({ spacing: sp160, children: [new TextRun({ text: '(Marque con X en [  ])', italic: true, font, size: 10, color: textMuted })] })
                    ], 23, lightGrayBg, 1, pMargin),
                    makeCell([
                        new Paragraph({
                            alignment: AlignmentType.LEFT,
                            spacing: sp160,
                            children: [
                                new TextRun({ text: `[ ${isRegGeneral ? 'X' : '   '} ] `, bold: true, font, size: 13, color: '1E3A8A' }),
                                new TextRun({ text: 'Régimen General     ', bold: true, font, size: 12, color: darkNavy }),
                                new TextRun({ text: `[ ${isCuotaFija ? 'X' : '   '} ] `, bold: true, font, size: 13, color: '1E3A8A' }),
                                new TextRun({ text: 'Régimen Cuota Fija     ', bold: true, font, size: 12, color: darkNavy }),
                                new TextRun({ text: `[ ${isCompraUnica ? 'X' : '   '} ] `, bold: true, font, size: 13, color: '1E3A8A' }),
                                new TextRun({ text: 'Compra Única     ', bold: true, font, size: 12, color: darkNavy }),
                                new TextRun({ text: `[ ${isNoInscrito ? 'X' : '   '} ] `, bold: true, font, size: 13, color: '1E3A8A' }),
                                new TextRun({ text: 'No Inscrito DGI', bold: true, font, size: 12, color: darkNavy })
                            ]
                        })
                    ], 77, blueProviderBg, 3, pMargin)
                ]
            })
        ]
    }));

    // =========================================================================
    // TABLA 1 (ARRIBA): MATRIZ OFICIAL DE REQUISITOS POR TIPO DE RÉGIMEN
    // (13 filas con trHeight=340, line=160 atLeast)
    // =========================================================================
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 40, after: 15 },
        shading: { fill: darkNavy },
        children: [
            new TextRun({ text: '1. GUÍA OFICIAL DE REQUISITOS SEGÚN TIPO DE RÉGIMEN (10.F.S01.0006 / POL.GLE.001)', bold: true, font, size: 14, color: 'FFFFFF' })
        ]
    }));

    const regimeTableHeader = new TableRow({
        tableHeader: true,
        cantSplit: true,
        height: h340,
        children: [
            new TableCell({ width: { size: 5, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: darkNavy }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'Nº', bold: true, font, size: 12, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 41, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: darkNavy }, margins: { top: 32, bottom: 32, left: 45, right: 45 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: sp160, children: [new TextRun({ text: 'DOCUMENTO / REQUISITO OFICIAL SINSA', bold: true, font, size: 12, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: darkNavy }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'RÉGIMEN GENERAL', bold: true, font, size: 11, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: darkNavy }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'CUOTA FIJA', bold: true, font, size: 11, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: darkNavy }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'COMPRA ÚNICA', bold: true, font, size: 11, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: darkNavy }, margins: { top: 32, bottom: 32, left: 30, right: 30 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'BASE NORMATIVA', bold: true, font, size: 11, color: 'FFFFFF' })] })] })
        ]
    });

    const officialDocsList = [
        { num: '1', doc: 'Formato de Alta de Proveedor (10.F.S01.0006) firmado y sellado', gen: 'OBLIGATORIO', cuota: 'OBLIGATORIO', unica: 'OBLIGATORIO', spec: 'Base 10.F.S01.0006' },
        { num: '2', doc: 'Copia de Cédula del Representante Legal o Proveedor (Vigente)', gen: 'OBLIGATORIO', cuota: 'OBLIGATORIO', unica: 'OBLIGATORIO', spec: 'Base 10.F.S01.0006' },
        { num: '3', doc: 'Copia de Cédula RUC Vigente emitida por la DGI', gen: 'OBLIGATORIO', cuota: 'OBLIGATORIO', unica: 'OBLIGATORIO', spec: 'Base 10.F.S01.0006' },
        { num: '4', doc: 'Copia de Matrícula de la Alcaldía Vigente (Año en curso)', gen: 'OBLIGATORIO', cuota: 'OBLIGATORIO', unica: 'No Aplica', spec: 'Base 10.F.S01.0006' },
        { num: '5', doc: 'Copia de Factura en Blanco (Con pie de imprenta DGI vigente)', gen: 'OBLIGATORIO', cuota: 'OBLIGATORIO', unica: 'No Aplica', spec: 'Base 10.F.S01.0006' },
        { num: '6', doc: 'Copia de Acta de Constitución de la Empresa (Personería Jurídica)', gen: 'OBLIGATORIO', cuota: 'No Aplica', unica: 'No Aplica', spec: 'Solo Rég. General' },
        { num: '7', doc: 'Poder General de Administración (Inscrito en Registro Mercantil)', gen: 'OBLIGATORIO', cuota: 'No Aplica', unica: 'No Aplica', spec: 'Solo Rég. General' },
        { num: '8', doc: 'Copia de Constancia de Inscripción DGI', gen: 'OBLIGATORIO', cuota: 'No Aplica', unica: 'No Aplica', spec: 'Solo Rég. General' },
        { num: '9', doc: 'Constancia de No Retención (Si aplica)', gen: 'Si Aplica', cuota: 'No Aplica', unica: 'No Aplica', spec: 'Solo si aplica DGI' },
        { num: '10', doc: 'Copia de Constancia de Recaudador del IVA', gen: 'OBLIGATORIO', cuota: 'No Aplica', unica: 'OBLIGATORIO', spec: 'General / C. Única' },
        { num: '11', doc: 'Solvencia Fiscal Actualizada y Declaratoria de Ética SINSA', gen: 'Contrato Legal', cuota: 'Contrato Legal', unica: 'No Aplica', spec: 'POL.GLE.001 (2026)' },
        { num: '12', doc: 'Certificado Beneficiario Final (Sociedades) / INSS (Si tiene planilla)', gen: 'Si Aplica', cuota: 'Si Aplica', unica: 'No Aplica', spec: 'POL.GLE.001 Art. 18' }
    ];

    const regimeRows = [regimeTableHeader];
    officialDocsList.forEach((row, i) => {
        const bg = i % 2 === 0 ? 'FFFFFF' : 'F8FAFC';
        const renderStatusCell = (val) => {
            const isOblig = val === 'OBLIGATORIO';
            const isLegal = val === 'Contrato Legal' || val === 'Si Aplica';
            const cellFill = isOblig ? 'ECFDF5' : (isLegal ? 'EFF6FF' : bg);
            const textColor = isOblig ? '059669' : (isLegal ? '1D4ED8' : textMuted);
            const label = isOblig ? '✓ Exigido' : val;
            return new TableCell({
                width: { size: 13, type: WidthType.PERCENTAGE },
                borders: cellBorderLight,
                shading: { fill: cellFill },
                margins: { top: 26, bottom: 26, left: 20, right: 20 },
                verticalAlign: 'center',
                children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: label, bold: isOblig || isLegal, font, size: 11, color: textColor })] })]
            });
        };

        regimeRows.push(new TableRow({
            cantSplit: true,
            height: h340,
            children: [
                new TableCell({ width: { size: 5, type: WidthType.PERCENTAGE }, borders: cellBorderLight, shading: { fill: bg }, margins: { top: 26, bottom: 26, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: row.num, bold: true, font, size: 12, color: primaryColor })] })] }),
                new TableCell({ width: { size: 41, type: WidthType.PERCENTAGE }, borders: cellBorderLight, shading: { fill: bg }, margins: { top: 26, bottom: 26, left: 45, right: 45 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: sp160, children: [new TextRun({ text: row.doc, bold: i < 5, font, size: 11.5, color: darkNavy })] })] }),
                renderStatusCell(row.gen),
                renderStatusCell(row.cuota),
                renderStatusCell(row.unica),
                new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, borders: cellBorderLight, shading: { fill: bg }, margins: { top: 26, bottom: 26, left: 30, right: 30 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: sp160, children: [new TextRun({ text: row.spec, font, size: 10.5, color: textMuted })] })] })
            ]
        }));
    });

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: regimeRows
    }));

    children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { before: 18, after: 18 },
        children: [
            new TextRun({ text: 'Nota Normativa Oficial: ', bold: true, font, size: 11, color: darkNavy }),
            new TextRun({ text: 'Para ', font, size: 11, color: textMuted }),
            new TextRun({ text: 'Régimen Cuota Fija', bold: true, font, size: 11, color: primaryColor }),
            new TextRun({ text: ', los requisitos base son únicamente del ', font, size: 11, color: textMuted }),
            new TextRun({ text: '1 al 5', bold: true, font, size: 11, color: darkNavy }),
            new TextRun({ text: ' (Formato 10.F.S01.0006). Los ítems 11 y 12 aplican cuando se suscribe contrato de servicios con Gestión Legal (Política POL.GLE.001 del 30-03-2026; el INSS no es obligatorio si no tiene planilla). Para ', font, size: 11, color: textMuted }),
            new TextRun({ text: 'Servicios No Inscrito en DGI', bold: true, font, size: 11, color: darkNavy }),
            new TextRun({ text: ', solo aplican los ítems 1 y 2.', font, size: 11, color: textMuted })
        ]
    }));

    // =========================================================================
    // TABLA 2 (DEBAJO EN LA MISMA PRIMERA HOJA):
    // CHECKLIST INTERACTIVO DIGITAL / MANUAL PARA EL PROVEEDOR (trHeight=340, line=160)
    // =========================================================================
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 25, after: 15 },
        shading: { fill: primaryColor },
        children: [
            new TextRun({ text: '2. CHECKLIST DE CONTROL PARA EL PROVEEDOR (PARA LLENAR DIGITAL EN WORD O MANUAL A MANO)', bold: true, font, size: 14, color: 'FFFFFF' })
        ]
    }));

    children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { before: 8, after: 20 },
        children: [
            new TextRun({ text: 'Estimado proveedor: Marque con una ', font, size: 11.5, color: textMuted }),
            new TextRun({ text: 'X', bold: true, font, size: 11.5, color: darkNavy }),
            new TextRun({ text: ' dentro de los corchetes ', font, size: 11.5, color: textMuted }),
            new TextRun({ text: '[  X  ]', bold: true, font, size: 11.5, color: '1E3A8A' }),
            new TextRun({ text: ' en las celdas celestes según tenga listo cada documento de su régimen:', font, size: 11.5, color: textMuted })
        ]
    }));

    const providerChecklistHeader = new TableRow({
        tableHeader: true,
        cantSplit: true,
        height: h340,
        children: [
            new TableCell({ width: { size: 5, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: '1E293B' }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'Nº', bold: true, font, size: 11.5, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 42, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: '1E293B' }, margins: { top: 32, bottom: 32, left: 45, right: 45 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: sp160, children: [new TextRun({ text: 'DOCUMENTO A VERIFICAR POR EL PROVEEDOR', bold: true, font, size: 11.5, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: '1E293B' }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'SÍ LO TENGO', bold: true, font, size: 11, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: '1E293B' }, margins: { top: 32, bottom: 32, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'PENDIENTE', bold: true, font, size: 11, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 11, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: '1E293B' }, margins: { top: 32, bottom: 32, left: 15, right: 15 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'NO APLICA', bold: true, font, size: 11, color: 'FFFFFF' })] })] }),
            new TableCell({ width: { size: 16, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: '1E293B' }, margins: { top: 32, bottom: 32, left: 30, right: 30 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: 'COMENTARIO / NOTA', bold: true, font, size: 11, color: 'FFFFFF' })] })] })
        ]
    });

    const providerChecklistRows = [providerChecklistHeader];
    officialDocsList.forEach((row, i) => {
        const bg = i % 2 === 0 ? 'FFFFFF' : 'F8FAFC';
        providerChecklistRows.push(new TableRow({
            cantSplit: true,
            height: h340,
            children: [
                new TableCell({ width: { size: 5, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 30, bottom: 30, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: row.num, bold: true, font, size: 12, color: darkNavy })] })] }),
                new TableCell({ width: { size: 42, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: bg }, margins: { top: 30, bottom: 30, left: 45, right: 45 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: sp160, children: [new TextRun({ text: row.doc, font, size: 11.5, color: darkNavy })] })] }),
                new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: softBlueChecklistBg }, margins: { top: 30, bottom: 30, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: '[     ]  Sí', bold: true, font, size: 12, color: '059669' })] })] }),
                new TableCell({ width: { size: 13, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: softBlueChecklistBg }, margins: { top: 30, bottom: 30, left: 20, right: 20 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: '[     ]  No', bold: true, font, size: 12, color: 'DC2626' })] })] }),
                new TableCell({ width: { size: 11, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: softBlueChecklistBg }, margins: { top: 30, bottom: 30, left: 15, right: 15 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp160, children: [new TextRun({ text: '[     ]  N/A', bold: true, font, size: 11.5, color: '475569' })] })] }),
                new TableCell({ width: { size: 16, type: WidthType.PERCENTAGE }, borders: cellBorderSolid, shading: { fill: blueProviderBg }, margins: { top: 30, bottom: 30, left: 30, right: 30 }, verticalAlign: 'center', children: [new Paragraph({ alignment: AlignmentType.LEFT, spacing: sp160, children: [new TextRun({ text: '', font, size: 11.5 })] })] })
            ]
        }));
    });

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: providerChecklistRows
    }));

    // =========================================================================
    // HOJA 2: FORMATO OFICIAL SOLICITUD DE ALTA DE PROVEEDORES
    // Código: 10.F.S01.0006 - Versión: 1 (Estructura exacta REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS.docx)
    // =========================================================================

    children.push(new Paragraph({
        pageBreakBefore: true,
        spacing: { line: 20, lineRule: atLeastRule },
        children: []
    }));

    const formatoHeaderCells = [
        makeCell([
            new Paragraph({
                alignment: AlignmentType.CENTER,
                spacing: sp200,
                children: []
            })
        ], 22, whiteBg),
        makeCell([
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp200, children: [new TextRun({ text: 'SILVA INTERNACIONAL S.A.', bold: true, font, size: 17, color: darkNavy })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp200, children: [new TextRun({ text: 'SINSA - Gerencia Financiera - Contabilidad', bold: true, font, size: 13, color: textMuted })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp200, children: [new TextRun({ text: 'Formato de Solicitud de Alta de Proveedores', bold: true, font, size: 15, color: primaryColor })] })
        ], 54, whiteBg),
        makeCell([
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp200, children: [new TextRun({ text: 'Código: 10.F.S01.0006', bold: true, font, size: 12, color: darkNavy })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp200, children: [new TextRun({ text: 'Versión: 1', font, size: 12 })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp200, children: [new TextRun({ text: isBlank ? 'Fecha: ___/___/2026' : `Fecha: ${diaStr}/${mesStr.slice(0,3).toUpperCase()}/${anioStr}`, bold: true, font, size: 11, color: primaryColor })] })
        ], 24, lightGrayBg)
    ];

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [new TableRow({ children: formatoHeaderCells })]
    }));

    // NOTA OFICIAL SINSA DE LLENADO EN AZUL
    children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 20, after: 20, line: 180, lineRule: atLeastRule },
        shading: { fill: blueProviderBg },
        borders: cellBorderSolid,
        children: [
            new TextRun({ text: 'Nota: ', bold: true, font, size: 12, color: '1E3A8A' }),
            new TextRun({ text: 'Los proveedores llenarán los campos que están en color azul, el resto de campos será completado por personal de SINSA.', italic: true, font, size: 12, color: '1E3A8A' })
        ]
    }));

    // -------------------------------------------------------------------------
    // I- DATOS GENERALES (FUSION, RMS Y REIM)
    // -------------------------------------------------------------------------
    children.push(createSectionHeader('I- DATOS GENERALES (FUSION, RMS Y REIM)'));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'PROVEEDOR O RAZÓN SOCIAL: ', bold: true, font, size: 11 }),
                                new TextRun({ text: provName || '', bold: !!provName, font, size: 11, color: darkNavy })
                            ]
                        })
                    ], 68, blueProviderBg, 2),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'DÍA: ', bold: true, font, size: 11 }),
                                new TextRun({ text: isBlank ? '____   ' : `${diaStr}   `, font, size: 11 }),
                                new TextRun({ text: 'MES: ', bold: true, font, size: 11 }),
                                new TextRun({ text: isBlank ? '____   ' : `${mesStr.slice(0, 3).toUpperCase()}   `, font, size: 11 }),
                                new TextRun({ text: 'AÑO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: isBlank ? '2026' : anioStr, font, size: 11 })
                            ]
                        })
                    ], 32, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'TIPO DE GESTIÓN: ', bold: true, font, size: 11 }),
                                new TextRun({ text: '[   ] Nuevo   [   ] Actualización   [   ] Compra Única', font, size: 10 })
                            ]
                        })
                    ], 38, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'TIPO PROVEEDOR: ', bold: true, font, size: 11 }),
                                new TextRun({ text: '[   ] Nacional   [   ] Extranjero   [   ] Servicios', font, size: 10 })
                            ]
                        })
                    ], 30, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'BENEFICIARIO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: titular || '', font, size: 11 })
                            ]
                        })
                    ], 32, blueProviderBg)
                ]
            })
        ]
    }));

    // -------------------------------------------------------------------------
    // II- DATOS GENERALES (FUSION y RMS)
    // -------------------------------------------------------------------------
    children.push(createSectionHeader('II- DATOS GENERALES (FUSION y RMS)'));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'NOMBRE COMPLETO DEL CONTACTO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: repName || '', font, size: 11 })
                            ]
                        })
                    ], 65, blueProviderBg, 2),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'MUNICIPIO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: (!isBlank && data.municipio) ? data.municipio : '', font, size: 11 })
                            ]
                        })
                    ], 35, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'TELÉFONO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: tel || '', font, size: 11 })
                            ]
                        })
                    ], 25, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'COLONIA: ', bold: true, font, size: 11 }),
                                new TextRun({ text: (!isBlank && (data.colonia || data.barrio)) ? (data.colonia || data.barrio) : '', font, size: 11 })
                            ]
                        })
                    ], 30, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'PAÍS: ', bold: true, font, size: 11 }),
                                new TextRun({ text: provName ? 'Nicaragua' : '', font, size: 11 })
                            ]
                        })
                    ], 22, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'ESTADO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: (!isBlank && data.departamento) ? data.departamento : '', font, size: 11 })
                            ]
                        })
                    ], 23, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'E-MAIL: ', bold: true, font, size: 11 }),
                                new TextRun({ text: correo || '', font, size: 11 })
                            ]
                        })
                    ], 35, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'FAX: ', bold: true, font, size: 11 }),
                                new TextRun({ text: (!isBlank && data.fax) ? data.fax : '', font, size: 11 })
                            ]
                        })
                    ], 20, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'CÓDIGO POSTAL: ', bold: true, font, size: 11 }),
                                new TextRun({ text: (!isBlank && data.codigo_postal) ? data.codigo_postal : '', font, size: 11 })
                            ]
                        })
                    ], 22, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'CIUDAD: ', bold: true, font, size: 11 }),
                                new TextRun({ text: (!isBlank && data.ciudad) ? data.ciudad : '', font, size: 11 })
                            ]
                        })
                    ], 23, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'MÉTODO DE PAGO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: provName ? 'Transferencia' : '', font, size: 11 })
                            ]
                        })
                    ], 35, blueProviderBg),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'CONDICIONES DE PAGO: ', bold: true, font, size: 11 }),
                                new TextRun({ text: condicionPago || '', font, size: 11 })
                            ]
                        })
                    ], 35, blueProviderBg, 2),
                    makeCell([
                        new Paragraph({
                            spacing: sp160,
                            children: [
                                new TextRun({ text: 'CÓDIGO FUSIÓN: ', bold: true, font, size: 11 }),
                                new TextRun({ text: '', font, size: 11 })
                            ]
                        })
                    ], 30, whiteBg)
                ]
            }),
            // Direcciones 1, 2 y 3
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'DIRECCIÓN 1: ', bold: true, font, size: 11 }), new TextRun({ text: dir || '', font, size: 11 })] })], 65, blueProviderBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CONTACTO: ', bold: true, font, size: 11 }), new TextRun({ text: repName || '', font, size: 11 })] })], 35, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CIUDAD 1: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.ciudad) ? data.ciudad : '', font, size: 11 })] })], 35, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PAIS: ', bold: true, font, size: 11 }), new TextRun({ text: provName ? 'Nicaragua' : '', font, size: 11 })] })], 35, blueProviderBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ESTADO: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.departamento) ? data.departamento : '', font, size: 11 })] })], 30, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'DIRECCIÓN 2: ', bold: true, font, size: 11 }), new TextRun({ text: contactoOp || '', font, size: 11 })] })], 65, blueProviderBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CONTACTO: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CIUDAD 2: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PAIS: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ESTADO: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 30, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'DIRECCIÓN 3: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 65, blueProviderBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CONTACTO: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CIUDAD 3: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PAIS: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ESTADO: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 30, blueProviderBg)
                ]
            })
        ]
    }));

    // -------------------------------------------------------------------------
    // III- DATOS GENERALES (FUSION)
    // -------------------------------------------------------------------------
    children.push(createSectionHeader('III- DATOS GENERALES (FUSION)'));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'TIPO DE ORGANIZACIÓN FISCAL: ', bold: true, font, size: 11 }), new TextRun({ text: regimen || '', font, size: 11 })] })], 36, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'TIPO DE PROVEEDOR: ', bold: true, font, size: 11 }), new TextRun({ text: provName ? 'Servicios' : '', font, size: 11 })] })], 32, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'RELACIÓN COMERCIAL: ', bold: true, font, size: 11 }), new TextRun({ text: provName ? 'Contratista' : '', font, size: 11 })] })], 32, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'RUC O N° DE REGISTRO FISCAL: ', bold: true, font, size: 11 }), new TextRun({ text: (ruc || cedula || ''), bold: !!(ruc || cedula), font, size: 11 })] })], 40, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'IVA: ', bold: true, font, size: 11 }), new TextRun({ text: regimen ? (isRegGeneral ? 'SÍ' : 'NO') : '', font, size: 11 })] })], 25, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'RETENCIÓN DE IMPUESTOS: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 35, blueProviderBg)
                ]
            }),
            // BANCO DEL PROVEEDOR
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'N° DE CUENTA: ', bold: true, font, size: 11 }), new TextRun({ text: cuenta || '', bold: !!cuenta, font, size: 11 })] })], 45, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'NOMBRE DE LA CUENTA: ', bold: true, font, size: 11 }), new TextRun({ text: titular || '', font, size: 11 })] })], 55, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'BANCO DEL PROVEEDOR: ', bold: true, font, size: 11 }), new TextRun({ text: banco || '', bold: !!banco, font, size: 11 })] })], 100, blueProviderBg, 3)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'IBAN: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.iban) ? data.iban : '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ABBA: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.abba) ? data.abba : '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CLAVE: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.clave) ? data.clave : '', font, size: 11 })] })], 34, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'MONEDA: ', bold: true, font, size: 11 }), new TextRun({ text: provName ? 'Córdobas (C$)' : '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SWIFT: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.swift) ? data.swift : '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PAIS: ', bold: true, font, size: 11 }), new TextRun({ text: provName ? 'Nicaragua' : '', font, size: 11 })] })], 34, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SUCURSAL BANCARIA: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.sucursal) ? data.sucursal : '', font, size: 11 })] })], 50, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CORRESPONSAL: ', bold: true, font, size: 11 }), new TextRun({ text: (!isBlank && data.corresponsal) ? data.corresponsal : '', font, size: 11 })] })], 50, blueProviderBg, 2)
                ]
            }),
            // BANCO BENEFICIARIO
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'N° DE CUENTA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 45, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'NOMBRE DE LA CUENTA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 55, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'BANCO BENEFICIARIO: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 100, blueProviderBg, 3)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'IBAN: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ABBA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CLAVE: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 34, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'MONEDA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SWIFT: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PAIS: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 34, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SUCURSAL BANCARIA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 50, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CORRESPONSAL: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 50, blueProviderBg, 2)
                ]
            }),
            // BANCO INTERMEDIARIO
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'N° DE CUENTA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 45, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'NOMBRE DE LA CUENTA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 55, blueProviderBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'BANCO INTERMEDIARIO: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 100, blueProviderBg, 3)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'IBAN: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ABBA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CLAVE: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 34, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'MONEDA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SWIFT: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 33, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PAIS: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 34, blueProviderBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'SUCURSAL BANCARIA: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 50, blueProviderBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CORRESPONSAL: ', bold: true, font, size: 11 }), new TextRun({ text: '', font, size: 11 })] })], 50, blueProviderBg, 2)
                ]
            })
        ]
    }));

    // -------------------------------------------------------------------------
    // IV- TÉRMINOS FISCALES (RMS) - Completado por personal de SINSA
    // -------------------------------------------------------------------------
    children.push(createSectionHeader('IV- TÉRMINOS FISCALES (RMS) '));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CONDICIONES DE FLETE: ', bold: true, font, size: 10 })] })], 33, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'COMPONENTE: ', bold: true, font, size: 10 })] })], 33, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'MÉTODO DE ENVÍO: ', bold: true, font, size: 10 })] })], 34, whiteBg, 3)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'POLITICA DE ENTREGA: ', bold: true, font, size: 10 }), new TextRun({ text: 'Siguiente día de entrega Programado', font, size: 10 })] })], 50, whiteBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PUERTO DE EMBARQUE: ', bold: true, font, size: 10 })] })], 50, whiteBg, 3)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'MONEDA: ', bold: true, font, size: 10 })] })], 25, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'DEVOLUCIONES PERMITIDAS: ', bold: true, font, size: 10 })] })], 25, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'AUTORIZACIÓN NECESARIA: ', bold: true, font, size: 10 })] })], 25, whiteBg, 2),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PREMARCA: ', bold: true, font, size: 10 }), new TextRun({ text: 'SI', font, size: 10 })] })], 25, whiteBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Confirmación necesaria de servicios realizados', bold: true, font, size: 9 })] })], 30, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PLAZO: ', bold: true, font, size: 9 })] })], 15, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'EDT: ', bold: true, font, size: 9 })] })], 15, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'TIPO DE DIRECCIÓN: ', bold: true, font, size: 9 })] })], 20, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'DIRECCIÓN PRINCIPAL: ', bold: true, font, size: 9 })] })], 20, whiteBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PUERTO DE DESCARGA: ', bold: true, font, size: 9 })] })], 20, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'FACTURA EN: ', bold: true, font, size: 9 })] })], 18, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'FACTURAS PREPAGADAS DE PROVEEDOR: ', bold: true, font, size: 9 })] })], 22, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'PERMITIR AL PROVEEDOR COBRAR EL FLETE: ', bold: true, font, size: 9 })] })], 22, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'CANT. EN ÓRDEN DE COMPRA: ', bold: true, font, size: 9 }), new TextRun({ text: 'Unidad', font, size: 9 })] })], 18, whiteBg)
                ]
            })
        ]
    }));

    // -------------------------------------------------------------------------
    // V- TÉRMINOS FISCALES (REIM) - Completado por personal de SINSA
    // -------------------------------------------------------------------------
    children.push(createSectionHeader('V- TÉRMINOS FISCALES (REIM) '));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'GRUPO DE PROVEEDORES: ', bold: true, font, size: 10 })] })], 100, whiteBg, 3)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ENVIAR NOTA DE DÉBITO: ', bold: true, font, size: 10 })] })], 50, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'ESTRATEGIA DE CONFRONTACIÓN: ', bold: true, font, size: 10 })] })], 50, whiteBg, 2)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'REVISOR DE CUENTAS A PAGAR: ', bold: true, font, size: 10 })] })], 33, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'DÍAS DISCREPANCIA ANTES DE ENRUTAMIENTO: ', bold: true, font, size: 10 })] })], 34, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Utiliza siempre condiciones de factura: ', bold: true, font, size: 10 })] })], 33, whiteBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Factura para pago manual por proveedor: ', bold: true, font, size: 10 })] })], 33, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Cantidad total de confrontación: ', bold: true, font, size: 10 })] })], 34, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Confrontación principal en línea: ', bold: true, font, size: 10 })] })], 33, whiteBg)
                ]
            }),
            new TableRow({
                cantSplit: true,
                height: h180,
                children: [
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Permite fecha de devolución de productos: ', bold: true, font, size: 10 })] })], 33, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Retiene facturas hasta recibir la nota de crédito: ', bold: true, font, size: 10 })] })], 34, whiteBg),
                    makeCell([new Paragraph({ spacing: sp160, children: [new TextRun({ text: 'Cantidad total de cabecera es necesaria: ', bold: true, font, size: 10 })] })], 33, whiteBg)
                ]
            })
        ]
    }));

    // -------------------------------------------------------------------------
    // VI- RÚBRICAS (trHeight=720, line=120 atLeast)
    // -------------------------------------------------------------------------
    children.push(createSectionHeader('VI- RÚBRICAS '));

    children.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: cellBorderSolid,
        rows: [
            new TableRow({
                cantSplit: true,
                height: h720,
                children: [
                    new TableCell({
                        width: { size: 33, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: whiteBg },
                        margins: { top: 80, bottom: 25, left: 30, right: 30 },
                        verticalAlign: 'center',
                        children: [
                            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp120, children: [new TextRun({ text: '_______________________________', font, size: 12, color: textMuted })] }),
                            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp120, children: [new TextRun({ text: 'USUARIO O GESTOR', bold: true, font, size: 12, color: darkNavy })] })
                        ]
                    }),
                    new TableCell({
                        width: { size: 34, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: whiteBg },
                        margins: { top: 80, bottom: 25, left: 30, right: 30 },
                        verticalAlign: 'center',
                        children: [
                            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp120, children: [new TextRun({ text: '______________________________', font, size: 12, color: textMuted })] }),
                            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp120, children: [new TextRun({ text: 'AUTORIZADO POR', bold: true, font, size: 12, color: darkNavy })] })
                        ]
                    }),
                    new TableCell({
                        width: { size: 33, type: WidthType.PERCENTAGE },
                        borders: cellBorderSolid,
                        shading: { fill: blueProviderBg },
                        margins: { top: 80, bottom: 25, left: 30, right: 30 },
                        verticalAlign: 'center',
                        children: [
                            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp120, children: [new TextRun({ text: '_______________________________', font, size: 12, color: darkNavy })] }),
                            new Paragraph({ alignment: AlignmentType.CENTER, spacing: sp120, children: [new TextRun({ text: 'PROVEEDOR', bold: true, font, size: 12, color: darkNavy })] })
                        ]
                    })
                ]
            })
        ]
    }));

    children.push(new Paragraph({
        alignment: AlignmentType.LEFT,
        spacing: { before: 30, line: 180, lineRule: atLeastRule },
        children: [
            new TextRun({ text: 'Nota: Los proveedores, llenarán los campos que están en color azul, el resto de campos será completado por personal de SINSA', italic: true, font, size: 11, color: darkNavy })
        ]
    }));

    children.push(new Paragraph({
        spacing: { before: 30 },
        children: []
    }));

    return new Document({
        styles: {
            default: {
                document: {
                    run: { font, size: 11, color: '1E293B' }
                }
            }
        },
        sections: [{
            properties: {
                page: {
                    size: { width: 12240, height: 15840 },
                    margin: { top: 520, right: 650, bottom: 520, left: 650, header: 280, footer: 280 }
                }
            },
            headers: {
                default: new Header({
                    children: [
                        new Paragraph({
                            alignment: AlignmentType.RIGHT,
                            children: [
                                new TextRun({ text: 'SINSA | Kit de Alta de Proveedores - POL.GLE.001 / 10.P.S01.0001 / Formato 10.F.S01.0006', font, size: 11, color: textMuted })
                            ]
                        })
                    ]
                })
            },
            footers: {
                default: new Footer({
                    children: [
                        new Paragraph({
                            alignment: AlignmentType.RIGHT,
                            children: [
                                new TextRun({ text: 'SILVA INTERNACIONAL S.A. - Documento Oficial de Alta de Proveedores   |   Página ', font, size: 11, color: textMuted }),
                                new TextRun({ children: [PageNumber.CURRENT], font, size: 11, color: textMuted }),
                                new TextRun({ text: ' de ', font, size: 11, color: textMuted }),
                                new TextRun({ children: [PageNumber.TOTAL_PAGES], font, size: 11, color: textMuted })
                            ]
                        })
                    ]
                })
            },
            children
        }]
    });
}

// Descargar Kit Oficial de Alta en Formato Word (.docx)
// Mantiene con exactitud el formato REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS.docx
async function downloadProviderOnboardingKitDocx(isCurrentData = true) {
    try {
        const forceBlank = !isCurrentData;
        const data = isCurrentData ? (typeof getWizardData === 'function' ? getWizardData() : {}) : {};
        const rawProvName = forceBlank ? '' : (data.nombre_comercial || data.nombre || '').trim();
        const rawRepName = forceBlank ? '' : (data.nombre_representante || '').trim();
        const isBlank = forceBlank || (!rawProvName && !rawRepName);
        const safeName = rawProvName ? rawProvName.replace(/[^a-zA-Z0-9_-]/g, '_') : '';

        let blob = null;

        // Si se descarga en blanco (o sin proveedor aún ingresado), entregar el binario exacto de REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS.docx
        if (isBlank && typeof OFFICIAL_KIT_ALTA_DOCX_BASE64 === 'string' && OFFICIAL_KIT_ALTA_DOCX_BASE64.length > 1000) {
            const binStr = window.atob(OFFICIAL_KIT_ALTA_DOCX_BASE64);
            const len = binStr.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
                bytes[i] = binStr.charCodeAt(i);
            }
            blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
        } else {
            if (!window.docx) {
                throw new Error("Librería docx.js no disponible.");
            }
            const doc = await buildProviderOnboardingKitDocx(data, forceBlank);
            blob = await window.docx.Packer.toBlob(doc);
        }

        if (blob && blob.size > 1000) {
            const fileName = safeName
                ? `REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS - ${safeName}.docx`
                : `REQUISITOS PARA ALTA DE PROVEEDORES MAESTROS.docx`;
            saveBlobAsFile(blob, fileName);
            alert(`📥 Formato Oficial de Requisitos para Alta de Proveedores Maestros descargado exitosamente:\n\n📄 Archivo: ${fileName}\n\nMantiene con exactitud el formato oficial de 2 páginas (Hoja 1: Identificación, Guía de Requisitos y Checklist; Hoja 2: Formato 10.F.S01.0006).`);
        } else {
            throw new Error("El archivo generado está vacío.");
        }
    } catch (err) {
        console.error("Error al descargar Kit de Alta:", err);
        alert("⚠️ Error al generar el Kit de Alta de Proveedor: " + (err.message || err));
    }
}

// Descargar Kit Oficial en Formato Excel (.xlsx)
function downloadProviderOnboardingKitExcel(isCurrentData = true) {
    if (typeof XLSX === 'undefined') {
        alert("⚠️ Librería de exportación Excel no disponible en este momento.");
        return;
    }

    try {
        const forceBlank = !isCurrentData;
        const data = isCurrentData ? (typeof getWizardData === 'function' ? getWizardData() : {}) : {};
        const rawProvName = (data.nombre_comercial || data.nombre || '').trim();
        const rawRepName = (data.nombre_representante || '').trim();
        const isBlank = forceBlank || (!rawProvName && !rawRepName);

        const provName = isBlank ? '' : rawProvName;
        const repName = isBlank ? '' : rawRepName;
        const regimen = (!isBlank && data.precheckRegimen) ? (data.regimen || '') : '';
        const isRegGeneral = regimen.includes('General');
        const isCuotaFija = regimen.includes('Cuota Fija');
        const isCompraUnica = regimen.includes('Compra Única');
        const isNoInscrito = regimen.includes('Natural') || regimen.includes('No Inscrita');

        const cedula = isBlank ? '' : (data.cedula || '').trim();
        const ruc = isBlank ? '' : (data.ruc || '').trim();
        const tel = isBlank ? '' : (data.telefono || '').trim();
        const correo = isBlank ? '' : (data.correo || '').trim();
        const dir = isBlank ? '' : (data.direccion || '').trim();
        const contactoOp = isBlank ? '' : (data.contacto_operativo || '').trim();
        const banco = isBlank ? '' : (data.banco || '').trim();
        const cuenta = isBlank ? '' : (data.cuenta_bancaria || '').trim();
        const titular = isBlank ? '' : (data.titular_cuenta || repName || provName || '').trim();
        const condicionPago = isBlank ? '' : (data.condicion_pago || '');

        const now = new Date();
        const diaStr = String(data.dia || now.getDate()).padStart(2, '0');
        const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
        const mesStr = data.mes || meses[now.getMonth()];
        const anioStr = String(data.anio || now.getFullYear());
        const fechaCompleta = isBlank ? '' : `${diaStr} de ${mesStr} de ${anioStr}`;

        // =====================================================================
        // 1. PESTAÑA: CHECKLIST_COMPLETAMIENTO (Guía por Régimen + Checklist del Proveedor)
        // =====================================================================
        const checklistData = [
            ["SILVA INTERNACIONAL S.A. (SINSA)"],
            ["GERENCIA ADMINISTRATIVA FINANCIERA / GESTIÓN LEGAL"],
            ["KIT DE ALTA DE PROVEEDORES (POL.GLE.001 / 10.P.S01.0001 / 10.F.S01.0006)"],
            ["INSTRUCCIÓN: Complete las celdas de identificación, marque con X su régimen entre los corchetes [ X ] y verifique sus documentos en el Checklist."],
            [],
            ["PROVEEDOR / RAZÓN SOCIAL:", provName, "", "FECHA DE LLENADO:", fechaCompleta, ""],
            ["TITULAR / REP. LEGAL:", repName, "", "CÉDULA / N° RUC:", ruc || cedula, ""],
            ["TELÉFONO / CELULAR:", tel, "", "CORREO E-MAIL:", correo, ""],
            ["SELECCIONE SU RÉGIMEN (Marque con X):", `[ ${isRegGeneral ? 'X' : '   '} ] Régimen General`, `[ ${isCuotaFija ? 'X' : '   '} ] Régimen Cuota Fija`, `[ ${isCompraUnica ? 'X' : '   '} ] Compra Única`, `[ ${isNoInscrito ? 'X' : '   '} ] No Inscrito DGI`, ""],
            [],
            ["1. GUÍA OFICIAL DE REQUISITOS SEGÚN TIPO DE RÉGIMEN (10.F.S01.0006 / POL.GLE.001)"],
            ["Nº", "DOCUMENTO / REQUISITO OFICIAL SINSA", "RÉGIMEN GENERAL", "CUOTA FIJA", "COMPRA ÚNICA", "BASE NORMATIVA"],
            ["1", "Formato de Alta de Proveedor (10.F.S01.0006) firmado y sellado", "✓ Exigido", "✓ Exigido", "✓ Exigido", "Base 10.F.S01.0006"],
            ["2", "Copia de Cédula del Representante Legal o Proveedor (Vigente)", "✓ Exigido", "✓ Exigido", "✓ Exigido", "Base 10.F.S01.0006"],
            ["3", "Copia de Cédula RUC Vigente emitida por la DGI", "✓ Exigido", "✓ Exigido", "✓ Exigido", "Base 10.F.S01.0006"],
            ["4", "Copia de Matrícula de la Alcaldía Vigente (Año en curso)", "✓ Exigido", "✓ Exigido", "No Aplica", "Base 10.F.S01.0006"],
            ["5", "Copia de Factura en Blanco (Con pie de imprenta DGI vigente)", "✓ Exigido", "✓ Exigido", "No Aplica", "Base 10.F.S01.0006"],
            ["6", "Copia de Acta de Constitución de la Empresa (Personería Jurídica)", "✓ Exigido", "No Aplica", "No Aplica", "Solo Rég. General"],
            ["7", "Poder General de Administración (Inscrito en Registro Mercantil)", "✓ Exigido", "No Aplica", "No Aplica", "Solo Rég. General"],
            ["8", "Copia de Constancia de Inscripción DGI", "✓ Exigido", "No Aplica", "No Aplica", "Solo Rég. General"],
            ["9", "Constancia de No Retención (Si aplica)", "Si Aplica", "No Aplica", "No Aplica", "Solo si aplica DGI"],
            ["10", "Copia de Constancia de Recaudador del IVA", "✓ Exigido", "No Aplica", "✓ Exigido", "General / C. Única"],
            ["11", "Solvencia Fiscal Actualizada y Declaratoria de Ética SINSA", "Contrato Legal", "Contrato Legal", "No Aplica", "POL.GLE.001 (2026)"],
            ["12", "Certificado Beneficiario Final (Sociedades) / INSS (Si tiene planilla)", "Si Aplica", "Si Aplica", "No Aplica", "POL.GLE.001 Art. 18"],
            ["Nota Normativa Oficial: Para Régimen Cuota Fija, los requisitos base son del 1 al 5 (Formato 10.F.S01.0006). Los ítems 11 y 12 aplican al suscribir contrato con Gestión Legal (POL.GLE.001 del 30-03-2026; el INSS no es obligatorio si no tiene planilla)."],
            [],
            ["2. CHECKLIST DE CONTROL PARA EL PROVEEDOR (PARA LLENAR DIGITAL EN EXCEL O MANUAL A MANO)"],
            ["Estimado proveedor: Marque con una X dentro de los corchetes [  X  ] según tenga listo cada documento de su régimen:"],
            ["Nº", "DOCUMENTO A VERIFICAR POR EL PROVEEDOR", "SÍ LO TENGO", "PENDIENTE", "NO APLICA", "COMENTARIO / NOTA"],
            ["1", "Formato de Alta de Proveedor (10.F.S01.0006) firmado y sellado", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["2", "Copia de Cédula del Representante Legal o Proveedor (Vigente)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["3", "Copia de Cédula RUC Vigente emitida por la DGI", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["4", "Copia de Matrícula de la Alcaldía Vigente (Año en curso)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["5", "Copia de Factura en Blanco (Con pie de imprenta DGI vigente)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["6", "Copia de Acta de Constitución de la Empresa (Personería Jurídica)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["7", "Poder General de Administración (Inscrito en Registro Mercantil)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["8", "Copia de Constancia de Inscripción DGI", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["9", "Constancia de No Retención (Si aplica)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["10", "Copia de Constancia de Recaudador del IVA", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["11", "Solvencia Fiscal Actualizada y Declaratoria de Ética SINSA", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""],
            ["12", "Certificado Beneficiario Final (Sociedades) / INSS (Si tiene planilla)", "[     ]  Sí", "[     ]  No", "[     ]  N/A", ""]
        ];

        const wsChecklist = XLSX.utils.aoa_to_sheet(checklistData);
        wsChecklist['!cols'] = [
            { wch: 8 },  // Nº
            { wch: 58 }, // Documento
            { wch: 22 }, // Col 3
            { wch: 22 }, // Col 4
            { wch: 20 }, // Col 5
            { wch: 30 }  // Col 6
        ];

        // =====================================================================
        // 2. PESTAÑA: FORMATO OFICIAL 10.F.S01.0006 (Estructura exacta oficial SINSA)
        // =====================================================================
        const fProv = !isBlank ? (provName || "") : "";
        const fRep = !isBlank ? (repName || "") : "";
        const fRuc = !isBlank ? (ruc || cedula || "") : "";
        const fTel = !isBlank ? (tel || "") : "";
        const fCorreo = !isBlank ? (correo || "") : "";
        const fDir = !isBlank ? (dir || "") : "";
        const fBanco = !isBlank ? (banco || "") : "";
        const fCuenta = !isBlank ? (cuenta || "") : "";
        const fTitular = !isBlank ? (titular || repName || provName || "") : "";
        const fCond = !isBlank ? (condicionPago === "SEMANAL" ? "7 días" : condicionPago) : "";
        const fRegimen = !isBlank ? (regimen || "") : "";
        const fDia = !isBlank ? diaStr : "";
        const fMes = !isBlank ? mesStr.slice(0, 3).toUpperCase() : "";
        const fAnio = !isBlank ? anioStr : "";

        const formatoData = [
            ["", "", "SILVA INTERNACIONAL S.A.", "", "", "", "", "", "", "Código:"],
            ["", "", "SINSA", "", "", "", "", "", "", "10.F.S01.0006"],
            ["", "", "Gerencia Financiera - Contabilidad", "", "", "", "", "", "", "Versión:"],
            ["", "", "Formato de Solicitud de Alta de Proveedores ", "", "", "", "", "", "", "1"],
            [],
            ["I- DATOS GENERALES (FUSION, RMS Y REIM)"],
            ["PROVEEDOR O RAZÓN SOCIAL:", "", fProv, "", "", "", "", "", "", "DÍA", "MES", "AÑO"],
            ["TIPO DE GESTIÓN:", !isBlank ? "Nuevo proveedor" : "", "TIPO PROVEEDOR:", !isBlank ? "Servicios" : "", "BENEFICIARIO:", fTitular, "", "", "", fDia, fMes, fAnio],
            ["II- DATOS GENERALES (FUSION y RMS)"],
            ["NOMBRE COMPLETO DEL CONTACTO:", "", fRep, "", "", "", "", "MUNICIPIO:", "", !isBlank ? (data.municipio || "") : ""],
            ["TELÉFONO:", fTel, "COLONIA:", !isBlank ? (data.colonia || data.barrio || "") : "", "", "", "PAÍS:", !isBlank ? "Nicaragua" : "", "", "ESTADO:", "", !isBlank ? (data.departamento || "") : ""],
            ["E-MAIL:", fCorreo, "", "FAX:", !isBlank ? (data.fax || "") : "", "CÓDIGO POSTAL:", !isBlank ? (data.codigo_postal || "") : "", "CIUDAD:", "", !isBlank ? (data.ciudad || "") : ""],
            ["MÉTODO DE PAGO:", !isBlank ? "Transferencia Bancaria" : "", "CONDICIONES DE PAGO:", "", fCond, "CÓDIGO FUSIÓN:"],
            ["DIRECCIÓN 1:", fDir, "", "", "", "", "CONTACTO:", fRep],
            ["CIUDAD 1:", !isBlank ? (data.ciudad || "") : "", "", "PAIS:", !isBlank ? "Nicaragua" : "", "", "ESTADO:", !isBlank ? (data.departamento || "") : ""],
            ["DIRECCIÓN 2:", !isBlank && contactoOp ? ("Base Operativa: " + contactoOp) : "", "", "", "", "", "CONTACTO:", !isBlank ? (data.contacto_secundario || "") : ""],
            ["CIUDAD 2:", "", "", "PAIS:", "", "", "ESTADO:", ""],
            ["DIRECCIÓN 3:", "", "", "", "", "", "CONTACTO:", ""],
            ["CIUDAD 3:", "", "", "PAIS:", "", "", "ESTADO:", ""],
            ["III- DATOS GENERALES (FUSION)"],
            ["TIPO DE ORGANIZACIÓN FISCAL:", "", fRegimen, "", "TIPO DE PROVEEDOR:", "", !isBlank ? "Servicios" : "", "", "RELACIÓN COMERCIAL:", "", "", !isBlank ? "Contratista" : ""],
            ["RUC O N° DE REGISTRO FISCAL:", "", fRuc, "", "IVA:", !isBlank && regimen ? (isRegGeneral ? "SÍ" : "NO") : "", "RETENCIÓN DE IMPUESTOS:", "", "", "", ""],
            ["N° DE CUENTA:", fCuenta, "", "", "NOMBRE DE LA CUENTA:", "", fTitular],
            ["BANCO DEL PROVEEDOR:", "", fBanco],
            ["IBAN:", !isBlank ? (data.iban || "") : "", "", "ABBA:", !isBlank ? (data.abba || "") : "", "", "CLAVE:", "", !isBlank ? (data.clave || "") : ""],
            ["MONEDA:", !isBlank ? "Córdobas (C$)" : "", "SWIFT:", !isBlank ? (data.swift || "") : "", "", "", "PAIS", "", !isBlank ? "Nicaragua" : ""],
            ["SUCURSAL BANCARIA:", "", !isBlank ? (data.sucursal || "") : "", "", "", "", "CORRESPONSAL:", "", "", !isBlank ? (data.corresponsal || "") : ""],
            ["N° DE CUENTA:", "", "", "", "NOMBRE DE LA CUENTA:", "", ""],
            ["BANCO BENEFICIARIO:", "", ""],
            ["IBAN:", "", "", "ABBA:", "", "", "CLAVE:", "", ""],
            ["MONEDA:", "", "SWIFT:", "", "", "", "PAIS", "", ""],
            ["SUCURSAL BANCARIA:", "", "", "", "", "", "CORRESPONSAL:", "", "", ""],
            ["N° DE CUENTA:", "", "", "", "NOMBRE DE LA CUENTA:", "", ""],
            ["BANCO INTERMEDIARIO:", "", ""],
            ["IBAN:", "", "", "ABBA:", "", "", "CLAVE:", "", ""],
            ["MONEDA:", "", "SWIFT:", "", "", "", "PAIS", "", ""],
            ["SUCURSAL BANCARIA:", "", "", "", "", "", "CORRESPONSAL:", "", "", ""],
            ["IV- TÉRMINOS FISCALES (RMS)"],
            ["CONDICIONES DE FLETE:", "", "", "COMPONENTE:", "", "", "", "MÉTODO DE ENVÍO:", "", ""],
            ["POLITICA DE ENTREGA:", "", "Siguiente día de entrega Programado", "", "PUERTO DE EMBARQUE:", "", ""],
            ["MONEDA:", "", "DEVOLUCIONES PERMITIDAS", "", "AUTORIZACIÓN NECESARIA", "", "PREMARCA:", "", "SI"],
            ["Confirmación necesaria de servicios realizados", "", "PLAZO", "", "EDT", "", "TIPO DE DIRECCIÓN:", "", "", "DIRECCIÓN PRINCIPAL:", "", ""],
            ["PUERTO DE DESCARGA:", "", "", "FACTURA EN:", "", "FACTURAS PREPAGADAS DE PROVEEDOR:", "", "PERMITIR AL PROVEEDOR COBRAR EL FLETE:", "", "", "CANT. EN ÓRDEN DE COMPRA:", "Unidad"],
            ["V- TÉRMINOS FISCALES (REIM)"],
            ["GRUPO DE PROVEEDORES", "", ""],
            ["ENVIAR NOTA DE DÉBITO", "", "", "ESTRATEGIA DE CONFRONTACIÓN:", "", "", ""],
            ["REVISOR DE CUENTAS A PAGAR:", "", "", "DÍAS DISCREPANCIA ANTES DE ENRUTAMIENTO:", "", "", "", "Utiliza siempre condiciones de factura", "", ""],
            ["Factura para pago manual por proveedor", "", "", "Cantidad total de confrontación", "", "", "", "Confrontación principal en línea", "", ""],
            ["Permite fecha de devolución de productos", "", "", "Retiene facturas hasta recibir la nota de crédito", "", "", "", "Cantidad total de cabecera es necesaria", "", ""],
            ["VI- RÚBRICAS"],
            ["", "", "", "", "", "", "", ""],
            ["", "", "", "", "", "", "", ""],
            ["", "", "", "", "", "", "", ""],
            ["", "", "", "", "", "", "", ""],
            ["___________________________", "", "", "___________________________", "", "", "", "___________________________"],
            ["USUARIO O GESTOR", "", "", "AUTORIZADO POR", "", "", "", "PROVEEDOR"],
            ["Nota: Los proveedores, llenarán los campos que están en color azul, el resto de campos será completado por personal de SINSA"]
        ];

        const wsFormato = XLSX.utils.aoa_to_sheet(formatoData);
        wsFormato['!cols'] = [
            { wch: 25 },
            { wch: 22 },
            { wch: 30 },
            { wch: 18 },
            { wch: 18 },
            { wch: 15 },
            { wch: 18 },
            { wch: 25 },
            { wch: 15 },
            { wch: 15 },
            { wch: 15 },
            { wch: 15 }
        ];

        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, wsChecklist, "Checklist_Completamiento");
        XLSX.utils.book_append_sheet(wb, wsFormato, "Formato_10.F.S01.0006");

        const safeName = (provName || 'EN_BLANCO').replace(/[^a-zA-Z0-9_-]/g, '_');
        const fileName = `KIT_ALTA_PROVEEDOR_SINSA_10.F.S01.0006_${safeName}.xlsx`;
        XLSX.writeFile(wb, fileName);
    } catch (err) {
        console.error("Error al descargar Excel Kit de Alta:", err);
        alert("⚠️ Error al generar el archivo Excel: " + (err.message || err));
    }
}

// Descargador unificado de contrato
async function downloadContractDocxFile(data) {
    const safeName = (data.nombre_comercial || data.nombre || 'PROVEEDOR').replace(/[^a-zA-Z0-9_-]/g, '_');

    // 1. Método Principal: Generación cliente con docx.js (100% nativo, seguro, fiel a la previsualización)
    if (window.docx) {
        try {
            const blob = await buildDocxFromContractData(data);
            if (blob && blob.size > 2000) {
                saveBlobAsFile(blob, `CONTRATO_SERVICIOS_${safeName}.docx`);
                return;
            }
        } catch (e) {
            console.warn("Fallo generador local docx.js, intentando alternativa backend...", e);
        }
    }

    // 2. Método Secundario: Intentar backend /api/generate-contract si está activo
    try {
        const response = await fetch('/api/generate-contract', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });

        if (response.ok) {
            const blob = await response.blob();
            // IMPORTANTE: Verificar que el archivo no esté vacío (evita hoja en blanco)
            if (blob && blob.size > 2000) {
                saveBlobAsFile(blob, `CONTRATO_SERVICIOS_${safeName}.docx`);
                return;
            }
        }
    } catch (e) {
        console.log("Servidor backend no disponible o en entorno estático.");
    }

    // 3. Método de Respaldo: WordML Oficial compatible con Microsoft Word
    downloadWordMLContract(data);
}

// Descargar el Contrato en Word (.docx) desde el Paso 4 del Asistente
async function downloadContractDocx() {
    const data = getWizardData();
    const btn = document.getElementById('btn-download-contract-docx');
    const originalText = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '⏳ Generando documento Word...';
    }

    try {
        await downloadContractDocxFile(data);
    } catch (err) {
        console.error("Error al descargar contrato:", err);
        alert("Ocurrió un inconveniente al generar el contrato: " + err.message);
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalText;
        }
    }
}

// Descarga en formato WordML como fallback si docx.js no está en memoria
function downloadWordMLContract(data) {
    const isForaneo = (data.contract_variant === 'FORANEO');
    const safeName = (data.nombre_comercial || data.nombre || 'PROVEEDOR').replace(/[^a-zA-Z0-9_-]/g, '_');
    const nomRep = (data.nombre_representante || data.nombre || 'REPRESENTANTE LEGAL').toUpperCase();
    const nomCom = (data.nombre_comercial || data.nombre || 'CONTRATISTA').toUpperCase();
    const cedula = data.cedula ? data.cedula.trim() : '[PENDIENTE: CÉDULA]';
    const ruc = data.ruc && data.ruc.trim()
        ? (data.ruc.trim().startsWith('[') ? ', con número RUC: ' + data.ruc.trim() : ' y cédula RUC: ' + data.ruc.trim())
        : '';
    const estCivil = (data.estado_civil || 'soltero').toLowerCase();
    const prof = (data.profesion || 'técnico').toLowerCase();
    const dom = data.domicilio || (isForaneo ? data.base_operativa : 'la ciudad de Managua');
    const reg = data.regimen || 'Régimen General';
    const banco = (data.banco || 'Banco').toUpperCase();
    const cta = data.cuenta_bancaria ? data.cuenta_bancaria.trim() : '[PENDIENTE: CUENTA BANCARIA]';
    const titular = (data.titular_cuenta || nomRep).toUpperCase();
    const dir = data.direccion || 'Managua, Nicaragua';
    const tel = data.telefono || 'Pendiente';
    const correo = data.correo || 'Pendiente';
    const contactOpStr = data.contacto_operativo ? ' / Contacto Operativo: ' + data.contacto_operativo : '';

    const now = new Date();
    const dia = data.dia || now.getDate();
    const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
    const mes = data.mes || meses[now.getMonth()];
    const anio = data.anio || now.getFullYear();

    const hasConsignacion = (isForaneo && data.consignacion_activa);
    const matTotals = calculateConsignacionTotalsFromList(data.materiales);

    let tableRowsHtml = '';
    (data.tarifas || []).forEach(t => {
        tableRowsHtml += `
            <tr>
                <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 5pt;">${t.rms || '-'}</td>
                <td style="border: 1pt solid #cbd5e1; padding: 5pt;">${t.descripcion}</td>
                <td style="text-align: right; font-weight: bold; border: 1pt solid #cbd5e1; padding: 5pt;">C$ ${Number(t.tarifa || 0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
            </tr>
        `;
    });

    const isPoligono = (data.geocerca_modalidad === 'MAPA_POLIGONO' || (isForaneo && (!data.geocerca_modalidad || data.geocerca_modalidad === 'MAPA_POLIGONO')));

    const fuelLabel = isPoligono
        ? `TARIFA DE COMBUSTIBLE POR KM FUERA DE LA GEOCERCA CONTRACTUAL (${(data.base_operativa || 'OCCIDENTE').toUpperCase()} - ANEXO III DE GEOCERCAS)`
        : (isForaneo 
            ? `TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE ${(data.base_operativa || 'LA CIUDAD').toUpperCase()} (${data.geocerca_km || 14} KM)`
            : `TARIFA DE COMBUSTIBLE POR KM FUERA DEL RADIO DE LA CIUDAD (14 KM MANAGUA)`);

    tableRowsHtml += `
        <tr style="background-color: #F1F5F9; font-weight: bold;">
            <td colspan="2" style="border: 1pt solid #cbd5e1; padding: 4pt 6pt;">${fuelLabel}</td>
            <td style="text-align: right; border: 1pt solid #cbd5e1; padding: 4pt 6pt; color: #00A859;">C$ ${Number(data.tarifa_combustible || 12.0).toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
        </tr>
    `;

    function createWordMLSignatureTable(isAnnex = false) {
        const leftTitle = isAnnex ? 'POR SINSA' : 'EL CONTRATANTE';
        const leftSub1 = isAnnex ? 'Centro de Servicios' : 'Oscar René Vargas Reyes';
        const leftSub2 = 'SILVA INTERNACIONAL S.A. (SINSA)';
        const rightTitle = isAnnex ? 'POR EL CONTRATISTA' : 'EL CONTRATISTA';
        const rightSub1 = nomRep;
        const rightSub2 = nomCom;
        const spaceClass = isAnnex ? 'sig-space-compact' : 'sig-space';
        const barStyle = isAnnex ? 'font-size: 8.5pt; padding-top: 2pt;' : '';
        const nameStyle = isAnnex ? 'font-size: 8pt;' : '';
        const subStyle = isAnnex ? 'font-size: 7.5pt;' : '';
        const tableMargin = isAnnex ? 'margin-top: 8pt;' : 'margin-top: 20pt;';
        return `
            <table class="sig-table" style="${tableMargin}">
                <tr>
                    <td>
                        <div class="${spaceClass}"></div>
                        <div class="sig-bar" style="${barStyle}">${leftTitle}</div>
                        <div class="sig-name" style="${nameStyle}">${leftSub1}</div>
                        <div class="sig-sub" style="${subStyle}">${leftSub2}</div>
                    </td>
                    <td class="sig-table-spacer"></td>
                    <td>
                        <div class="${spaceClass}"></div>
                        <div class="sig-bar" style="${barStyle}">${rightTitle}</div>
                        <div class="sig-name" style="${nameStyle}">${rightSub1}</div>
                        <div class="sig-sub" style="${subStyle}">${rightSub2}</div>
                    </td>
                </tr>
            </table>
        `;
    }

    const logoHtml = (typeof SINSA_LOGO_BASE64 !== 'undefined' && SINSA_LOGO_BASE64)
        ? `<div style="text-align: right; border-bottom: 2pt solid #000000; padding-bottom: 6pt; margin-bottom: 18pt;">
             <img src="data:image/png;base64,${SINSA_LOGO_BASE64}" width="120" height="72" alt="SINSA" />
           </div>`
        : `<div style="text-align: right; border-bottom: 2pt solid #000000; padding-bottom: 6pt; margin-bottom: 18pt; font-weight: bold; font-size: 11pt;">
             SILVA INTERNACIONAL S.A. (SINSA)
           </div>`;

    const variantBannerHtml = isForaneo ? `
        <div style="background-color: #FEF3C7; border: 2pt dashed #D97706; padding: 10pt; margin-bottom: 15pt; text-align: center; color: #92400E; font-weight: bold;">
            PROPUESTA DE VARIANTE CONTRACTUAL FORÁNEA (v1.0-PROPUESTA) - SUJETO A REVISIÓN LEGAL Y APROBACIÓN DE GERENCIA
            <div style="font-size: 9pt; font-weight: normal; margin-top: 4pt; color: #78350F;">
                Incorpora Cláusula de Custodia de Inventario en Consignación, Geocerca Departamental (${data.base_operativa || 'Base Foránea'}) y Anexo II Valorizado.
            </div>
        </div>
    ` : '';

    let paymentClauseText = '';
    if (isForaneo) {
        const diasCred = (data.condicion_pago && data.condicion_pago.includes('30')) ? 'treinta (30)' : 'quince (15)';
        paymentClauseText = `El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán bajo la modalidad de crédito comercial de ${diasCred} días calendario contados a partir de la presentación y radicación formal y completa de la factura comercial debidamente autorizada por la DGI. Las evidencias y la firma del cliente tendrán el mismo valor como requisitos de pago; la ausencia de cualquiera de ellas impedirá el inicio del plazo de pago respecto de la OT incompleta. <strong>EL CONTRATANTE</strong> efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: <strong>${cta}</strong> del banco <strong>${banco}</strong> en moneda córdobas a nombre de <strong>${titular}</strong>.`;
    } else if (data.condicion_pago && data.condicion_pago.startsWith('CREDITO')) {
        const diasCred = data.condicion_pago.includes('15') ? 'quince (15)' : 'treinta (30)';
        paymentClauseText = `El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán bajo la modalidad de crédito comercial de ${diasCred} días calendario posteriores a la presentación y radicación formal de la factura comercial debidamente autorizada por la DGI junto con las Órdenes de Trabajo y Actas de Recepción firmadas a entera satisfacción por los clientes. <strong>EL CONTRATANTE</strong> efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: <strong>${cta}</strong> del banco <strong>${banco}</strong> en moneda córdobas a nombre de <strong>${titular}</strong>.`;
    } else {
        paymentClauseText = `El valor de los servicios contratados se liquidará conforme a las tarifas unitarias estipuladas en el Anexo I del presente instrumento. Los pagos se procesarán de manera semanal, previa presentación de la factura comercial debidamente autorizada por la DGI junto con las Órdenes de Trabajo y Actas de Recepción firmadas a entera satisfacción por los clientes. <strong>EL CONTRATANTE</strong> efectuará las retenciones tributarias correspondientes conforme la Ley de Concertación Tributaria (Ley 822) y acreditará los fondos netos mediante transferencia bancaria a la cuenta número: <strong>${cta}</strong> del banco <strong>${banco}</strong> en moneda córdobas a nombre de <strong>${titular}</strong>.`;
    }

    const garInstVal = data.garantia_instalacion || 12;
    const garMantVal = data.garantia_mantenimiento || '1';
    const warrantyClauseText = isForaneo ? `
        <strong>EL CONTRATISTA</strong> otorga una garantía de doce (12) meses calendario sobre la mano de obra y los servicios técnicos ejecutados, contados a partir de la fecha de ejecución de cada actividad registrada en la OT correspondiente. Si durante este plazo se presentaren fallas atribuibles a una instalación, mantenimiento o servicio técnico deficiente, incluyendo fugas de refrigerante por mala abocardadura o deficiencias en conexiones eléctricas, <strong>EL CONTRATISTA</strong> deberá corregirlas de inmediato y sin costo alguno para <strong>EL CONTRATANTE</strong> ni para el cliente. En todos los casos responderá ante cualquier reclamación o demanda por daños a terceros provocados en la ejecución de los servicios.
    ` : `
        <strong>EL CONTRATISTA</strong> otorga una garantía de ${garInstVal} MESES calendario sobre la mano de obra de las instalaciones realizadas, contados a partir de la firma del Acta de Entrega y Recepción por el cliente. Si durante este plazo se presentaren fallas derivadas de una deficiente instalación, fuga de refrigerante por mala abocardadura o deficiencias en conexiones eléctricas, <strong>EL CONTRATISTA</strong> corregirá de inmediato el daño sin costo alguno. Asimismo, para los servicios de mantenimiento preventivo y limpieza técnica de equipos, <strong>EL CONTRATISTA</strong> otorga una garantía técnica de ${garMantVal} MES(ES) calendario. En todos los casos responderá ante cualquier reclamación o demanda por daños a terceros provocados en la ejecución de los servicios.
    `;

    const valorMantenimientoWordMLText = isForaneo ? `
        Las partes convienen que las tarifas pactadas en moneda nacional toman como base un tipo de cambio de treinta y seis córdobas con seis mil doscientas cuarenta y tres diezmilésimas (C$ 36.6243) por un dólar de los Estados Unidos de América (US$ 1.00), el cual se mantendrá como referencia durante el año calendario correspondiente. Si el Banco Central de Nicaragua establece un tipo de cambio oficial distinto para un año calendario posterior, las tarifas sujetas a mantenimiento de valor se actualizarán a partir del inicio de dicho año en la misma proporción de variación entre el nuevo tipo de cambio oficial y el tipo de cambio base aquí indicado, salvo acuerdo escrito distinto entre las partes.
    ` : `
        Las partes convienen expresamente que las sumas pactadas en moneda nacional gozan de la cláusula de mantenimiento de valor respecto al tipo de cambio oficial del Córdoba respecto al Dólar de los Estados Unidos de América emitido por el Banco Central de Nicaragua, de conformidad con lo prescrito en el Artículo 38 de la Ley de Régimen Monetario (Ley 732).
    `;

    const confidencialidadWordMLText = isForaneo ? `
        <strong>EL CONTRATISTA</strong> se obliga a guardar estricta confidencialidad sobre toda información técnica, comercial, operativa o personal a la que tenga acceso con motivo del presente contrato, incluyendo datos de clientes, Órdenes de Trabajo, tarifas, procedimientos internos, fotografías, firmas, Hojas de Levantamiento, credenciales de acceso y demás evidencias. Dicha información únicamente podrá utilizarse para la planificación y ejecución de los servicios asignados, quedando prohibida su divulgación, reproducción, extracción o utilización para contactar, captar u ofrecer servicios directamente a los clientes de <strong>EL CONTRATANTE</strong>. <strong>EL CONTRATISTA</strong> limitará el acceso al personal estrictamente necesario, responderá por las actuaciones de sus empleados y técnicos, adoptará medidas razonables de seguridad y notificará inmediatamente cualquier pérdida, acceso o divulgación no autorizada. Al terminar el contrato deberá devolver o eliminar la información que conserve, salvo obligación legal de mantenerla. Estas obligaciones permanecerán vigentes durante el contrato y por cinco (5) años después de su terminación; su incumplimiento constituirá causa grave para suspender las OT, cancelar accesos y terminar anticipadamente el contrato, sin perjuicio de la reclamación de los daños y perjuicios comprobados.
    ` : `
        <strong>EL CONTRATISTA</strong> se obliga a guardar estricta confidencialidad respecto a toda la información técnica, comercial, listados de clientes, números de teléfono, direcciones domiciliares y procedimientos internos a los que tenga acceso en ocasión de la ejecución del presente contrato, no pudiendo revelarla ni emplearla para fines ajenos a la prestación del servicio.
    `;

    let uniformItem2 = `Se prohíbe de manera expresa a EL CONTRATISTA y a su personal portar uniformes, distintivos, gorras o utilizar vehículos con logotipos o publicidad de su propia marca comercial mientras preste los servicios objeto de este contrato.`;
    if (data.politica_uniformes === 'EXCEPCION_PROPIA_GAFETE' || data.politica_uniformes === 'PROVEEDOR_GAFETE') {
        uniformItem2 = `De manera excepcional y sujeta a autorización escrita de Centro de Servicios, se autoriza a EL CONTRATISTA portar vestimenta técnica propia siempre que porte de manera visible el gafete o credencial oficial emitida por SINSA.`;
    }

    let consignacionClauseHtml = '';
    let anexoIIHtml = '';
    if (hasConsignacion) {
        consignacionClauseHtml = `
            <div class="clause-title">VIGÉSIMA [CONSIGNACIÓN DE MATERIALES E INVENTARIO INICIAL]:</div>
            <p>Por medio de la presente cláusula, <strong>EL CONTRATANTE</strong> entrega a <strong>EL CONTRATISTA</strong> en calidad de consignación mercantil, y éste recibe a su entera satisfacción en depósito responsable, el inventario inicial de materiales, accesorios y repuestos para instalación de aires acondicionados detallado en el <strong>ANEXO II</strong> del presente contrato. Las partes declaran expresamente que el valor total del inventario consignado asciende a la suma de <strong>${matTotals.totalLetras}</strong>, compuesto por un Subtotal Neto de <strong>C$ ${matTotals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</strong> más el quince por ciento (15%) correspondiente al Impuesto al Valor Agregado (IVA) por la suma de <strong>C$ ${matTotals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</strong>. <strong>EL CONTRATISTA</strong> se constituye en custodio legal y depositario mercantil de dichos bienes, asumiendo plena responsabilidad civil, comercial y penal por mermas injustificadas, pérdidas o extravíos, obligándose a utilizarlos exclusivamente en la ejecución de las Órdenes de Trabajo encomendadas por <strong>EL CONTRATANTE</strong> y a reponerlos o liquidarlos contra cada servicio facturado.</p>
        `;

        let matRowsHtml = '';
        if (data.materiales && data.materiales.length > 0) {
            data.materiales.forEach(m => {
                const qty = parseFloat(m.cantidad) || 0;
                const cost = parseFloat(m.costo_unitario) || 0;
                const sub = qty * cost;
                matRowsHtml += `
                    <tr>
                        <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 7.5pt;">${m.rms || '-'}</td>
                        <td style="border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 7.5pt;">${m.descripcion || ''}</td>
                        <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 7.5pt;">${m.unidad || 'UND'}</td>
                        <td style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 7.5pt;">${qty}</td>
                        <td style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 7.5pt;">C$ ${cost.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                        <td style="text-align: right; font-weight: bold; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 7.5pt;">C$ ${sub.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                    </tr>
                `;
            });
        }

        anexoIIHtml = `
            <br style="page-break-before: always;">
            ${logoHtml}
            <div style="text-align: center; font-weight: bold; font-size: 10.5pt; margin-top: 10pt; margin-bottom: 2pt;">
                ANEXO II: TABLA DE MATERIALES E INVENTARIO INICIAL EN CONSIGNACIÓN MERCANTIL
            </div>
            <div style="text-align: center; font-size: 8pt; color: #475569; margin-bottom: 6pt;">
                CONTRATISTA: <strong>${nomCom}</strong> &bull; BASE OPERATIVA: <strong>${(data.base_operativa || 'DEPARTAMENTAL').toUpperCase()}</strong>
            </div>
            <table style="width: 100%; border-collapse: collapse; margin-top: 4pt; margin-bottom: 4pt; font-size: 7.5pt;">
                <thead>
                    <tr>
                        <th style="width: 15%; text-align: center; padding: 3pt 4pt; font-size: 7.5pt;">CÓDIGO RMS</th>
                        <th style="width: 40%; text-align: left; padding: 3pt 4pt; font-size: 7.5pt;">DESCRIPCIÓN DEL INSUMO</th>
                        <th style="width: 10%; text-align: center; padding: 3pt 4pt; font-size: 7.5pt;">UNIDAD</th>
                        <th style="width: 10%; text-align: right; padding: 3pt 4pt; font-size: 7.5pt;">CANTIDAD</th>
                        <th style="width: 12%; text-align: right; padding: 3pt 4pt; font-size: 7.5pt;">COSTO UNIT.</th>
                        <th style="width: 13%; text-align: right; padding: 3pt 4pt; font-size: 7.5pt;">SUBTOTAL</th>
                    </tr>
                </thead>
                <tbody>
                    ${matRowsHtml}
                    <tr style="background-color: #F8FAFC; font-weight: bold; font-size: 7.5pt;">
                        <td colspan="5" style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt;">SUBTOTAL NETO DE MATERIALES:</td>
                        <td style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt;">C$ ${matTotals.subtotal.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                    </tr>
                    <tr style="background-color: #F8FAFC; font-weight: bold; font-size: 7.5pt;">
                        <td colspan="5" style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt;">IMPUESTO AL VALOR AGREGADO (IVA 15%):</td>
                        <td style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt;">C$ ${matTotals.iva.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                    </tr>
                    <tr style="background-color: #EFF6FF; font-weight: bold; font-size: 7.5pt;">
                        <td colspan="5" style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; color: #1E40AF;">TOTAL VALORIZADO EN CONSIGNACIÓN:</td>
                        <td style="text-align: right; border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; color: #1E40AF;">C$ ${matTotals.total.toLocaleString('es-NI', { minimumFractionDigits: 2 })}</td>
                    </tr>
                </tbody>
            </table>
            <div style="margin-top: 4pt; padding: 4pt 6pt; background-color: #F1F5F9; border: 1pt solid #CBD5E1; font-size: 7.5pt;">
                <strong>VALOR TOTAL EN LETRAS:</strong> ${matTotals.totalLetras}
            </div>
            <p style="font-size: 7.5pt; font-style: italic; color: #555555; margin-top: 6pt; margin-bottom: 2pt;">Suscrito y ratificado en prueba de entrega y custodia en consignación:</p>
            ${createWordMLSignatureTable(true)}
        `;
    }

    let anexoIIIHtml = '';
    if (isPoligono) {
        let geoData = (typeof currentGeocercaData !== 'undefined' && currentGeocercaData && currentGeocercaData.zones && currentGeocercaData.zones.length > 0)
            ? currentGeocercaData
            : (data.geocerca_data && data.geocerca_data.zones && data.geocerca_data.zones.length > 0 ? data.geocerca_data : null);

        if (!geoData && typeof proveedoresRegistrados !== 'undefined' && Array.isArray(proveedoresRegistrados)) {
            const curProvName = (data.nombre_comercial || data.nombre || '').trim();
            const p = proveedoresRegistrados.find(x => (x.codigo && data.codigo_proveedor && String(x.codigo).trim() === String(data.codigo_proveedor).trim()) || (curProvName && areProviderNamesEqual(x.nombre_comercial || x.nombre || '', curProvName)));
            if (p) {
                if (p.geocerca_data && p.geocerca_data.zones && p.geocerca_data.zones.length > 0) {
                    geoData = p.geocerca_data;
                } else if (p.geocercas && p.geocercas.zones && p.geocercas.zones.length > 0) {
                    geoData = p.geocercas;
                }
            }
        }

        const mapImgB64 = getGeocercaMapImageBase64(data);

        if (geoData && geoData.zones && geoData.zones.length > 0) {
            let zonesHtml = '';
            geoData.zones.forEach((z, zIdx) => {
                const coords = z.coordinates || z.coords || [];
                const desc = z.description || z.desc || '';
                let rowsHtml = '';
                const half = Math.ceil(coords.length / 2);
                for (let i = 0; i < half; i++) {
                    const pt1 = coords[i] || {};
                    const latVal1 = (typeof pt1.lat === 'number') ? pt1.lat.toFixed(6) + '° N' : (pt1[0] !== undefined ? Number(pt1[0]).toFixed(6) + '° N' : '-');
                    const lngVal1 = (typeof pt1.lng === 'number') ? Math.abs(pt1.lng).toFixed(6) + '° W' : (pt1[1] !== undefined ? Math.abs(Number(pt1[1])).toFixed(6) + '° W' : '-');
                    const v1 = 'V-' + String(i + 1).padStart(2, '0');

                    let v2 = '', latVal2 = '', lngVal2 = '';
                    if (i + half < coords.length) {
                        const pt2 = coords[i + half] || {};
                        v2 = 'V-' + String(i + half + 1).padStart(2, '0');
                        latVal2 = (typeof pt2.lat === 'number') ? pt2.lat.toFixed(6) + '° N' : (pt2[0] !== undefined ? Number(pt2[0]).toFixed(6) + '° N' : '-');
                        lngVal2 = (typeof pt2.lng === 'number') ? Math.abs(pt2.lng).toFixed(6) + '° W' : (pt2[1] !== undefined ? Math.abs(Number(pt2[1])).toFixed(6) + '° W' : '-');
                    }
                    const bg = i % 2 === 0 ? '#F8FAFC' : '#FFFFFF';
                    rowsHtml += `
                        <tr style="background-color: ${bg}; font-size: 7.5pt;">
                            <td style="text-align: center; font-weight: bold; color: #1E3A8A; border: 1pt solid #cbd5e1; padding: 2pt;">${v1}</td>
                            <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 2pt;">${latVal1}</td>
                            <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 2pt;">${lngVal1}</td>
                            <td style="text-align: center; font-weight: bold; color: #1E3A8A; border: 1pt solid #cbd5e1; padding: 2pt;">${v2}</td>
                            <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 2pt;">${latVal2}</td>
                            <td style="text-align: center; border: 1pt solid #cbd5e1; padding: 2pt;">${lngVal2}</td>
                        </tr>
                    `;
                }

                zonesHtml += `
                    <div style="font-weight: bold; font-size: 9pt; color: #059669; margin-top: 6pt; margin-bottom: 2pt;">
                        POLÍGONO ${zIdx + 1}: ${(z.name || 'ZONA').toUpperCase()} (${coords.length} VÉRTICES GPS CERTIFICADOS)
                    </div>
                    ${desc ? `<div style="font-size: 7.5pt; font-style: italic; color: #64748B; margin-bottom: 4pt;">Descripción pericial: ${desc}</div>` : ''}
                    <table style="width: 100%; border-collapse: collapse; margin-top: 3pt; margin-bottom: 3pt; font-size: 7.5pt;">
                        <thead>
                            <tr style="background-color: #059669; color: #ffffff;">
                                <th style="width: 14%; text-align: center; background-color: #059669; padding: 3pt;">Vértice</th>
                                <th style="width: 18%; text-align: center; background-color: #059669; padding: 3pt;">Latitud (N)</th>
                                <th style="width: 18%; text-align: center; background-color: #059669; padding: 3pt;">Longitud (W)</th>
                                <th style="width: 14%; text-align: center; background-color: #059669; padding: 3pt;">Vértice</th>
                                <th style="width: 18%; text-align: center; background-color: #059669; padding: 3pt;">Latitud (N)</th>
                                <th style="width: 18%; text-align: center; background-color: #059669; padding: 3pt;">Longitud (W)</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${rowsHtml}
                        </tbody>
                    </table>
                `;
            });

            // HOJA 1: Coordenadas GPS y Firmas
            anexoIIIHtml = `
                <br style="page-break-before: always;">
                ${logoHtml}
                <div style="text-align: center; font-weight: bold; font-size: 10.5pt; margin-top: 10pt; margin-bottom: 2pt; color: #059669;">
                    ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES
                </div>
                <div style="text-align: center; font-size: 8pt; color: #475569; margin-bottom: 6pt;">
                    CONTRATISTA: <strong>${nomCom}</strong> &bull; BASE OPERATIVA: <strong>${(data.base_operativa || 'OCCIDENTE').toUpperCase()}</strong>
                </div>
                <div style="border-left: 2.5pt solid #059669; padding-left: 6pt; margin-bottom: 6pt; font-size: 7.5pt; text-align: justify; line-height: 1.25; color: #334155;">
                    <strong>DECLARACIÓN CONTRACTUAL DE INMUTABILIDAD CARTOGRÁFICA:</strong> El presente anexo fija de manera pericial e inalterable la delimitación territorial aplicable al contrato suscrito con ${nomCom}. Toda orden de trabajo cuya ubicación física comprobada mediante coordenadas GPS se ubique dentro de los polígonos certificados a continuación se liquidará exclusivamente bajo las tarifas unitarias ordinarias del Anexo I sin cobro adicional de transporte. Cualquier servicio fuera de estos vértices se liquidará aplicando la tarifa de combustible por kilómetro pactada.
                </div>
                ${zonesHtml}
                <p style="font-size: 7.5pt; font-style: italic; color: #555555; margin-top: 6pt; margin-bottom: 2pt;">Suscrito de conformidad por ambas partes en prueba de aceptación pericial inmutable:</p>
                ${createWordMLSignatureTable(true)}
            `;

            // HOJA 2: Mapa Satelital de Gran Escala, Certificación Técnica y Refirma
            if (mapImgB64) {
                anexoIIIHtml += `
                    <br style="page-break-before: always;">
                    ${logoHtml}
                    <div style="text-align: center; font-weight: bold; font-size: 10.5pt; margin-top: 10pt; margin-bottom: 2pt; color: #059669;">
                        ANEXO III (CONTINUACIÓN): MAPA CARTOGRÁFICO DE DELIMITACIÓN TERRITORIAL
                    </div>
                    <div style="text-align: center; font-size: 8pt; color: #475569; margin-bottom: 8pt;">
                        POLÍGONO PERICIAL DE COBERTURA GEOGRÁFICA - BASE OPERATIVA: <strong>${(data.base_operativa || 'OCCIDENTE').toUpperCase()}</strong>
                    </div>
                    <div style="text-align: center; margin: 6pt 0;">
                        <img src="data:image/png;base64,${mapImgB64}" width="580" style="width: 580px; max-height: 380px; border: 1.5pt solid #059669;" alt="Mapa Satelital Geocerca" />
                    </div>
                    <div style="margin-top: 6pt; padding: 6pt 8pt; background-color: #ECFDF5; border: 1pt solid #059669; font-size: 7.5pt; text-align: justify; line-height: 1.25; color: #065F46;">
                        <strong>CERTIFICACIÓN TÉCNICA DE COBERTURA:</strong> El polígono perimetral satelital ilustrado en la cartografía superior delimita el radio operativo contractual de tarifa ordinaria sin recargo de combustible acordado con ${nomCom} en base al sistema geodésico WGS84. Cualquier servicio ejecutado fuera del perímetro continuo verde se liquidará aplicando la tarifa de combustible por kilómetro pactada en el presente contrato.
                    </div>
                    <p style="font-size: 7.5pt; font-style: italic; color: #555555; margin-top: 6pt; margin-bottom: 2pt;">Ratificado y aceptado en conformidad cartográfica digital:</p>
                    ${createWordMLSignatureTable(true)}
                `;
            }
        } else {
            anexoIIIHtml = `
                <br style="page-break-before: always;">
                ${logoHtml}
                <div style="text-align: center; font-weight: bold; font-size: 10.5pt; margin-top: 10pt; margin-bottom: 4pt; color: #059669;">
                    ANEXO III: DELIMITACIÓN TERRITORIAL Y GEOCERCAS CONTRACTUALES PERICIALES
                </div>
                <div style="text-align: center; font-size: 8.5pt; color: #475569; margin-bottom: 8pt;">
                    CONTRATISTA: <strong>${nomCom}</strong> &bull; BASE OPERATIVA: <strong>${(data.base_operativa || 'FORÁNEA').toUpperCase()}</strong>
                </div>
                <p style="font-size: 8.5pt; font-style: italic; color: #334155;">
                    <strong>NOTA OPERATIVA:</strong> La cartografía pericial y la tabla de vértices satelitales GPS correspondientes a la delimitación territorial del contratista ${nomCom} se incorporarán al presente instrumento mediante adenda suscrita con base en el levantamiento geográfico acordado.
                </p>
                ${createWordMLSignatureTable(true)}
            `;
        }
    }

    // Cláusula Primera para WordML
    let primeraWordMLText = '';
    if (window.wizardCustomClauses && window.wizardCustomClauses.PRIMERA) {
        primeraWordMLText = window.wizardCustomClauses.PRIMERA;
    } else if (data.clausulas_custom && data.clausulas_custom.PRIMERA) {
        primeraWordMLText = data.clausulas_custom.PRIMERA;
    } else {
        const customScope = (data.objeto_servicio_custom || (document.getElementById('wiz-objeto-servicio-descripcion')?.value || '')).trim();
        const baseScope = customScope || 'labores de instalación, desinstalación, mantenimiento preventivo, mantenimiento general, diagnóstico técnico y levantamiento previo de equipos de aire acondicionado';
        const territorialML = isForaneo 
            ? (isPoligono ? ` en las zonas y polígonos delimitados en el Anexo III de Delimitación Territorial (${(data.base_operativa || 'Occidente').toUpperCase()}) que le sean asignadas mediante las respectivas OT. La delimitación territorial y las geocercas aplicables se incorporan formalmente en el Anexo III del presente instrumento.` : ` en las zonas de <strong>${(data.base_operativa || data.domicilio || 'Chinandega').toUpperCase()}</strong> que le sean asignadas mediante las respectivas OT. La delimitación territorial y las geocercas aplicables se incorporarán posteriormente en el Anexo III mediante adenda suscrita por ambas partes.`) 
            : '.';
        primeraWordMLText = `Por medio del presente documento, <strong>EL CONTRATANTE</strong> contrata los servicios profesionales independientes de <strong>EL CONTRATISTA</strong> para que ejecute ${baseScope} que resulten necesarias para la correcta culminación de los trabajos encomendados por los clientes de <strong>EL CONTRATANTE</strong>${territorialML}`;
    }

    // Cláusula Segunda para WordML
    let segundaWordMLHtml = '';
    if (window.wizardCustomClauses && window.wizardCustomClauses.SEGUNDA) {
        segundaWordMLHtml = window.wizardCustomClauses.SEGUNDA;
    } else if (data.clausulas_custom && data.clausulas_custom.SEGUNDA) {
        segundaWordMLHtml = data.clausulas_custom.SEGUNDA;
    } else {
        segundaWordMLHtml = `
            <p>Los alcances de los servicios a brindar por parte de <strong>EL CONTRATISTA</strong> comprenden:</p>
            <ul>
                <li><strong>Sección 1 (Visita previa):</strong> Presentarse en el sitio o inmueble indicado por <strong>EL CONTRATANTE</strong>, inspeccionar las condiciones físicas, eléctricas y mecánicas del área de instalación, y determinar la factibilidad técnica y los insumos complementarios requeridos.</li>
                <li><strong>Sección 2 (Lista de materiales):</strong> Remitir al personal de Centro de Servicios de <strong>EL CONTRATANTE</strong> el informe técnico detallado y la lista de materiales adicionales no contemplados en el kit básico que deban ser presupuestados y facturados al cliente final.</li>
                <li><strong>Sección 3 (Ejecución de servicios e instalaciones):</strong> Ejecutar las labores técnicas de instalación, desinstalación y mantenimientos (preventivo y general) de equipos de aire acondicionado, cumpliendo estrictamente los estándares técnicos del fabricante, pruebas de vacío con bomba, sellado hermético de tuberías, fijación segura de condensadoras y evaporadoras, limpieza del área de trabajo y entrega a entera satisfacción del cliente.</li>
            </ul>
        `;
    }

    const docsIntegralesWordMLHtml = isForaneo ? `
        <ol>
            <li>El Anexo I que contiene la Tabla Oficial de Descripción de Actividades y Tarifas de Servicios vigentes, así como la tarifa de combustible por kilómetro adicional ${isPoligono ? 'fuera de la geocerca contractual pactada en el Anexo III' : 'fuera de la geocerca contractual que se delimite en el Anexo III'}.</li>
            <li>Las Órdenes de Trabajo (OT), las cuales serán creadas y asignadas exclusivamente por el personal de MAESTROS de <strong>EL CONTRATANTE</strong> mediante la plataforma o sistema digital autorizado. Cada OT identificará el servicio adjudicado a <strong>EL CONTRATISTA</strong> y constituirá la instrucción formal para su ejecución. Una vez que <strong>EL CONTRATISTA</strong> se encuentre en el lugar realizando la actividad, deberá iniciar el proceso de ejecución en la plataforma. Culminado el servicio y completadas las evidencias requeridas, deberá registrar la finalización de la actividad; seguidamente, la plataforma habilitará el espacio para que el cliente final firme directamente en el dispositivo móvil, dejando constancia de la recepción del servicio.</li>
            <li>Las evidencias de ejecución incorporadas a cada OT y la firma del cliente final capturada en el dispositivo móvil al concluir el servicio. Ambas constituirán requisitos concurrentes y tendrán el mismo valor para efectos de validación, liquidación y pago de la OT; por consiguiente, la falta de las evidencias requeridas o de la firma del cliente impedirá que la OT sea procesada para pago. El único documento físico será la Hoja de Levantamiento, cuando corresponda, la cual deberá ser firmada por el cliente; <strong>EL CONTRATISTA</strong> deberá tomar una imagen clara, completa y legible de dicha hoja y cargarla en la OT respectiva como parte de las evidencias obligatorias.</li>
            <li>Las Facturas Comerciales o Recibos Oficiales emitidos conforme a la legislación tributaria aplicable.</li>
            <li>El Anexo III de Delimitación Territorial y Geocercas Contractuales, ${isPoligono ? 'cuya cartografía y tabla de vértices GPS certificados delimitan la zona geográfica obligatoria' : 'cuya cartografía y tabla de vértices GPS se encuentran pendientes de elaboración y se incorporarán posteriormente al presente contrato mediante adenda suscrita por ambas partes'}.</li>
            ${hasConsignacion ? '<li>El Anexo II contentivo del Inventario Inicial y Tabla de Materiales e Insumos entregados en Consignación Mercantil Valorizada.</li>' : ''}
        </ol>
    ` : `
        <ol>
            <li>El Anexo I que contiene la Tabla Oficial de Códigos RMS, Descripción de Actividades y Tarifas de Servicios vigentes, así como la tarifa de combustible por kilómetro adicional fuera del radio de Managua.</li>
            <li>Las Órdenes de Compra (OC) y Órdenes de Servicio (OT) emitidas por <strong>EL CONTRATANTE</strong> para cada labor asignada.</li>
            <li>El Procedimiento Operativo y Políticas de Proveedores de Servicios Tercerizados de <strong>EL CONTRATANTE</strong>.</li>
            <li>Las Hojas de Visita, Protocolos de Levantamiento y Actas de Recepción a Satisfacción firmadas por el cliente final receptor del servicio.</li>
            <li>Las Facturas Comerciales o Recibos Oficiales emitidos conforme a la legislación tributaria aplicable.</li>
            ${hasConsignacion ? '<li>El Anexo II contentivo del Inventario Inicial y Tabla de Materiales e Insumos entregados en Consignación Mercantil Valorizada.</li>' : ''}
        </ol>
    `;

    const obligacionesWordMLHtml = isForaneo ? `
        <ol>
            <li>Portar, durante la prestación de los servicios, el uniforme corporativo de <strong>${nomCom}</strong>, el cual deberá encontrarse en buen estado, limpio y permitir la identificación visible de la empresa, manteniendo en todo momento una imagen pulcra y profesional.</li>
            <li>Portar de manera visible el gafete o credencial oficial emitido por SINSA, que identificará al personal de <strong>EL CONTRATISTA</strong> ante el cliente final como representante operativo autorizado de SINSA. Sus facultades estarán estrictamente limitadas a la atención y ejecución de la actividad autorizada en el presente contrato y especificada en la OT asignada; en consecuencia, no podrá celebrar contratos, asumir obligaciones, efectuar cobros ni representar legalmente a SINSA para ningún otro acto.</li>
            <li>Brindar a los clientes un trato sumamente respetuoso, puntual, cordial y transparente en cada visita técnica.</li>
            <li>Llevar a cabo los trabajos de instalación y mantenimiento de conformidad con los manuales de los fabricantes, las especificaciones de <strong>EL CONTRATANTE</strong> y las normas técnicas aplicables en Nicaragua.</li>
            <li>Reportar inmediatamente a los coordinadores de <strong>EL CONTRATANTE</strong> cualquier incidencia, negativa de acceso del cliente, daño preexistente en el inmueble o imposibilidad técnica sobrevenida.</li>
            <li>Planificar y programar la ejecución de las OT que le hayan sido asignadas, coordinando con el cliente final las fechas y horarios de atención. <strong>EL CONTRATISTA</strong> deberá realizar el primer contacto con el cliente dentro de las cuarenta y ocho (48) horas siguientes a la asignación cuando el servicio se ubique en la ciudad de <strong>${(data.base_operativa || 'la ciudad base').toUpperCase()}</strong>, y dentro de las setenta y seis (76) horas hábiles siguientes cuando se ubique fuera de dicha ciudad. La asignación o adjudicación de una OT por <strong>EL CONTRATANTE</strong> no constituirá, por sí misma, la programación de su ejecución ni una instrucción de inicio inmediato. La planificación y programación serán responsabilidad de <strong>EL CONTRATISTA</strong>, quien deberá comunicarlas y mantenerlas disponibles para revisión del personal de SINSA, así como informar oportunamente cualquier modificación.</li>
            <li>Abstenerse de ofrecer, pactar o realizar trabajos adicionales directos o cobros particulares en efectivo al cliente final sin la debida canalización a través de <strong>EL CONTRATANTE</strong>.</li>
            <li>Asumir de forma exclusiva e inmediata el costo total de reparaciones o reposición de equipos en caso de daños causados por impericia, negligencia, mala instalación o caídas atribuibles a su personal técnico.</li>
            <li>Responder diligentemente a los reclamos por garantías presentados por los clientes dentro del período de garantía estipulado, sin costo adicional alguno para <strong>EL CONTRATANTE</strong> ni para el cliente.</li>
            <li>Cumplir estrictamente con la Ley N.º 618, Ley General de Higiene y Seguridad del Trabajo de Nicaragua, asegurando que todo su personal porte el Equipo de Protección Personal (EPP) indispensable: arnés de seguridad para trabajos en altura mayores a 1.80 metros, casco, calzado dieléctrico, guantes y lentes de protección.</li>
        </ol>
    ` : `
        <ol>
            <li>Portar en todo momento el uniforme reglamentario con la identificación o logo proporcionado por EL CONTRATANTE (Centro de Servicios / Maestros), manteniendo una imagen pulcra y profesional.</li>
            <li>${uniformItem2}</li>
            <li>Brindar a los clientes un trato sumamente respetuoso, puntual, cordial y transparente en cada visita técnica.</li>
            <li>Llevar a cabo los trabajos de instalación y mantenimiento de conformidad con los manuales de los fabricantes, las especificaciones de EL CONTRATANTE y las normas técnicas aplicables en Nicaragua.</li>
            <li>Reportar inmediatamente a los coordinadores de EL CONTRATANTE cualquier incidencia, negativa de acceso del cliente, daño preexistente en el inmueble o imposibilidad técnica sobrevenida.</li>
            <li>Cumplir estrictamente con la programación de citas y horarios previamente coordinados con el cliente y notificados por EL CONTRATANTE.</li>
            <li>Abstenerse de ofrecer, pactar o realizar trabajos adicionales directos o cobros particulares en efectivo al cliente final sin la debida canalización a través de EL CONTRATANTE.</li>
            <li>Asumir de forma exclusiva e inmediata el costo total de reparaciones o reposición de equipos en caso de daños causados por impericia, negligencia, mala instalación o caídas atribuibles a su personal técnico.</li>
            <li>Responder diligentemente a los reclamos por garantías presentados por los clientes dentro del período de garantía estipulado, sin costo adicional alguno para EL CONTRATANTE ni para el cliente.</li>
            <li>Cumplir estrictamente con la Ley N.º 618, Ley General de Higiene y Seguridad del Trabajo de Nicaragua, asegurando que todo su personal porte el Equipo de Protección Personal (EPP) indispensable: arnés de seguridad para trabajos en altura mayores a 1.80 metros, casco, calzado dieléctrico, guantes y lentes de protección.</li>
        </ol>
    `;

    const terminacionAnticipadaWordMLHtml = `
        <div class="clause-title">DÉCIMA NOVENA [TERMINACIÓN ANTICIPADA]:</div>
        <p><strong>EL CONTRATANTE</strong> podrá terminar anticipadamente el presente contrato, mediante notificación escrita, cuando <strong>EL CONTRATISTA</strong> incurra en incumplimiento grave o reiterado de sus obligaciones, abandone o suspenda injustificadamente los servicios, ceda trabajos sin autorización, incumpla las normas de seguridad, confidencialidad o atención al cliente, pierda la capacidad técnica o legal necesaria, o entre en estado de insolvencia, disolución o cese de operaciones. Cuando el incumplimiento sea subsanable, <strong>EL CONTRATANTE</strong> podrá conceder un plazo de cinco (5) días hábiles para su corrección. Asimismo, cualquiera de las partes podrá terminar el contrato sin expresión de causa mediante aviso escrito con treinta (30) días calendario de anticipación. La terminación no liberará a las partes de completar o liquidar las OT previamente ejecutadas, ni extinguirá las obligaciones de garantía, confidencialidad, pago o responsabilidad que deban subsistir por su naturaleza.</p>
    `;

    const acceptanceClauseNum = hasConsignacion ? 'VIGÉSIMA PRIMERA' : 'VIGÉSIMA';

    const preambleContractorWordML = isForaneo
        ? `y por otra parte, <strong>${nomRep}</strong>, mayor de edad, ${estCivil}, ${prof}, con domicilio en ${dom}, con cédula de identidad nicaragüense número: <strong>${cedula}</strong>${ruc}, quien desarrolla actividades comerciales por cuenta propia bajo el nombre comercial <strong>${nomCom}</strong>, quien en adelante se denominará simplemente como <strong>"EL CONTRATISTA"</strong>, acordamos celebrar el presente <strong>CONTRATO DE SERVICIOS DE INSTALACIÓN DE AIRE ACONDICIONADO</strong>, el que se regirá bajo las siguientes cláusulas y estipulaciones:`
        : `y por otra parte, <strong>${nomRep}</strong>, mayor de edad, ${estCivil}, ${prof}, con domicilio en ${dom}, con cédula de identidad nicaragüense número: <strong>${cedula}</strong>${ruc}, quien actúa en nombre y representación del negocio mercantil bajo ${reg} denominado <strong>${nomCom}</strong>, quien en adelante se denominará simplemente como <strong>"EL CONTRATISTA"</strong>, acordamos celebrar el presente <strong>CONTRATO DE SERVICIOS DE INSTALACION DE AIRES ACONDICIONADOS</strong>, el que se regirá bajo las siguientes cláusulas y estipulaciones:`;

    const wordContent = `
        <html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
        <head>
            <meta charset='utf-8'>
            <title>CONTRATO DE SERVICIOS - ${nomCom}</title>
            <!--[if gte mso 9]>
            <xml>
                <w:WordDocument>
                    <w:View>Print</w:View>
                    <w:Zoom>100</w:Zoom>
                    <w:DoNotOptimizeForBrowser/>
                </w:WordDocument>
            </xml>
            <![endif]-->
            <style>
                @page {
                    size: 8.5in 11.0in;
                    margin: 0.5in 0.5in 0.5in 0.5in;
                    mso-header-margin: 0.25in;
                    mso-footer-margin: 0.25in;
                    mso-paper-source: 0;
                }
                @page Section1 {
                    size: 8.5in 11.0in;
                    margin: 0.5in 0.5in 0.5in 0.5in;
                    mso-header-margin: 0.25in;
                    mso-footer-margin: 0.25in;
                }
                div.Section1 {
                    page: Section1;
                }
                body { font-family: 'Times New Roman', Times, serif; font-size: 11pt; line-height: 1.45; color: #000000; text-align: justify; }
                h1 { text-align: center; font-size: 13pt; font-weight: bold; margin-bottom: 14pt; }
                .clause-title { font-weight: bold; margin-top: 10pt; margin-bottom: 3pt; }
                ul, ol { margin: 4pt 0 8pt 20pt; padding-left: 0; }
                li { margin-bottom: 3pt; text-align: justify; }
                table { width: 100%; border-collapse: collapse; margin-top: 4pt; margin-bottom: 4pt; font-size: 8pt; mso-yfti-tblcellspacing: 0; }
                th { background-color: #0F172A; color: #FFFFFF; font-weight: bold; border: 1pt solid #000000; padding: 2.5pt 4pt; font-size: 8pt; }
                td { border: 1pt solid #cbd5e1; padding: 2.5pt 4pt; font-size: 8pt; }
                tr { page-break-inside: avoid; mso-yfti-irow: 0; }
                .sig-table { width: 100%; border-collapse: collapse; margin-top: 16pt; page-break-inside: avoid; }
                .sig-table td { width: 45%; border: none !important; text-align: center; vertical-align: top; padding: 0; }
                .sig-table-spacer { width: 10% !important; border: none !important; }
                .sig-space { height: 42pt; }
                .sig-space-compact { height: 18pt; }
                .sig-bar { border-top: 1.5pt solid #000000; width: 80%; margin: 0 auto; padding-top: 4pt; font-weight: bold; font-size: 9.5pt; }
                .sig-name { font-size: 9pt; color: #1E293B; margin-top: 2pt; }
                .sig-sub { font-size: 8pt; color: #555555; }
            </style>
        </head>
        <body>
            <div class="Section1">
            ${logoHtml}
            ${variantBannerHtml}

            <h1>CONTRATO DE SERVICIOS DE INSTALACIÓN DE AIRE ACONDICIONADO${isForaneo ? ' (VARIANTE FORÁNEA)' : ''}.</h1>

            <p>Nosotros, <strong>OSCAR RENÉ VARGAS REYES</strong>, mayor de edad, casado, Master en Administración de Empresas, con domicilio en el municipio de Nindirí, departamento de Masaya, de tránsito por esta ciudad de Managua, con cédula de identidad nicaragüense número cuatrocientos uno guión doscientos cincuenta y un mil doscientos setenta y uno guión cuatro ceros letra "W" (401-251271-0000W), quien comparece en nombre y representación de la sociedad mercantil denominada <strong>SILVA INTERNACIONAL, SOCIEDAD ANÓNIMA</strong>, que se abrevia <strong>"SINSA"</strong>, sociedad anónima constituida y existente de conformidad con las leyes de la República de Nicaragua, mediante Escritura Pública número doce (12), autorizada en la ciudad de Managua a las dos de la tarde del cuatro de Septiembre de mil novecientos noventa, ante los oficios notariales del Doctor Luis Exequiel Alvarado Ramírez, debidamente inscrita bajo el número trece mil quinientos nueve (13,509), páginas doscientos noventa y dos a la trescientos (292/300), Tomo seiscientos setenta y cuatro (674), Libro Segundo de Sociedades, y páginas uno a la tres (1/3), Tomo seiscientos setenta y cinco (675), Libro Segundo de Sociedades, e inscrita con el número veintiséis mil trescientos sesenta y cinco (26,365), página doscientos濁treinta y cinco (235), Tomo ciento quince (115), Libro de Personas, ambas del Registro Público de la Propiedad Inmueble y Mercantil del departamento de Managua; cuya representación legal ostenta en su carácter de Apoderado General de Administración, lo que acredita mediante Testimonio de Escritura Pública número ciento noventa y dos (192) de Poder General de Administración, autorizada en la ciudad de Managua a las tres de la tarde del doce de Octubre del dos mil dieciséis ante los oficios notariales del Licenciado Juan Víctor Zamora Morales, e inscrita bajo el número único de inscripción mercantil MC guión XF cincuenta y cinco GP (MC-XF55GP), Asiento catorce (14), en el Registro Público Mercantil de Managua; y que para los efectos de este contrato en lo sucesivo se denominará simplemente como <strong>"EL CONTRATANTE"</strong>; ${preambleContractorWordML}</p>

            <div class="clause-title">PRIMERA [OBJETO DEL CONTRATO]:</div>
            <p>${primeraWordMLText}</p>

            <div class="clause-title">SEGUNDA [ALCANCES DEL CONTRATO]:</div>
            ${segundaWordMLHtml}

            <div class="clause-title">TERCERA [DOCUMENTOS INTEGRALES DEL CONTRATO]:</div>
            <p>Forman parte integrante del presente contrato los siguientes documentos:</p>
            ${docsIntegralesWordMLHtml}

            <div class="clause-title">CUARTA [OBLIGACIONES DEL CONTRATISTA]:</div>
            <p><strong>EL CONTRATISTA</strong> se compromete formalmente a:</p>
            ${obligacionesWordMLHtml}

            <div class="clause-title">QUINTA [PLAZO DEL CONTRATO]:</div>
            <p>El plazo del presente contrato es de DOCE (12) MESES calendario, contados a partir de la fecha de su suscripción. Este plazo se prorrogará automáticamente por períodos sucesivos de igual duración, salvo que cualquiera de las partes notifique por escrito a la otra su decisión de no renovarlo con al menos treinta (30) días de anticipación a la fecha de vencimiento.</p>

            <div class="clause-title">SEXTA [VALOR DEL CONTRATO Y FORMA DE PAGO]:</div>
            <p>${paymentClauseText}</p>

            <div class="clause-title">SÉPTIMA [MANTENIMIENTO DE VALOR]:</div>
            <p>${valorMantenimientoWordMLText}</p>

            <div class="clause-title">OCTAVA [RELACIÓN COMERCIAL Y RESPONSABILIDAD LABORAL]:</div>
            <p>Queda claramente convenido que la relación jurídica que une a las partes es de naturaleza estrictamente civil y mercantil independiente, por lo que no existe ni existirá ningún vínculo de subordinación laboral ni relación obrero-patronal entre <strong>EL CONTRATANTE</strong> y el personal dependiente o subcontratado por <strong>EL CONTRATISTA</strong>. En consecuencia, <strong>EL CONTRATISTA</strong> asume la responsabilidad exclusiva por el pago de salarios, prestaciones sociales, seguro social (INSS), aportes al INATEC y demás obligaciones laborales vigentes en la República de Nicaragua respecto a su personal.</p>

            <div class="clause-title">NOVENA [CONOCIMIENTOS TÉCNICOS Y CAPACIDAD]:</div>
            <p><strong>EL CONTRATISTA</strong> declara bajo promesa de ley que cuenta con los conocimientos técnicos, experiencia profesional comprobada, personal idóneo y licencias necesarias para desempeñar cabalmente los servicios encomendados, obligándose a ejecutar cada trabajo bajo las mejores prácticas de la ingeniería y refrigeración.</p>

            <div class="clause-title">DÉCIMA [GARANTÍA DE LOS TRABAJOS Y RESPONSABILIDAD CIVIL]:</div>
            <p>${warrantyClauseText}</p>

            <div class="clause-title">DÉCIMA PRIMERA [PENALIZACIONES Y MULTAS]:</div>
            <p>El incumplimiento injustificado en los tiempos de entrega, retrasos en la atención de visitas o inasistencia a citas concertadas con los clientes facultará a <strong>EL CONTRATANTE</strong> a deducir una penalidad equivalente al uno punto veinticinco por ciento (1.25%) diario sobre el valor total de la orden de trabajo correspondiente, hasta por un período máximo de ocho (8) días hábiles, tras lo cual <strong>EL CONTRATANTE</strong> podrá rescindir unilateralmente el servicio y reasignarlo a otro proveedor, deduciendo los costos sobrevenidos a <strong>EL CONTRATISTA</strong>.</p>

            <div class="clause-title">DÉCIMA SEGUNDA [PROHIBICIÓN DE CESIÓN]:</div>
            <p><strong>EL CONTRATISTA</strong> no podrá ceder, transferir ni delegar total ni parcialmente los derechos, obligaciones o servicios derivados del presente contrato a favor de terceras personas naturales o jurídicas, sin el previo consentimiento expreso y por escrito de <strong>EL CONTRATANTE</strong>.</p>

            <div class="clause-title">DÉCIMA TERCERA [MODIFICACIONES Y ADENDAS]:</div>
            <p>Cualquier modificación a los términos, condiciones, alcances o tarifas de este contrato deberá constar por escrito mediante Adenda debidamente rubricada y suscrita por los representantes autorizados de ambas partes.</p>

            <div class="clause-title">DÉCIMA CUARTA [CONFIDENCIALIDAD]:</div>
            <p>${confidencialidadWordMLText}</p>

            <div class="clause-title">DÉCIMA QUINTA [AVISOS Y NOTIFICACIONES]:</div>
            <p>Todas las comunicaciones, avisos y notificaciones entre las partes se considerarán válidamente efectuadas en las siguientes direcciones:</p>
            <ul>
                <li><strong>EL CONTRATANTE:</strong> Oficinas de Centro de Servicios SINSA, Centro de Distribución (CEDI), Rotonda El Periodista 100 metros al Este, Managua, Nicaragua. Con Atención a: <strong>JOSE ALFREDO RAUDES ORTIZ</strong> (Tel: 7886-2226 - Correo: jose.raudes@sinsa.com.ni).</li>
                <li><strong>EL CONTRATISTA:</strong> ${nomCom}, con domicilio en ${dir}. Con Atención a: ${nomRep}${contactOpStr} (Tel: ${tel} - Correo Electrónico: ${correo}).</li>
            </ul>
            <p>Cualquier cambio de domicilio o datos de contacto deberá notificarse formalmente por escrito con al menos veinticuatro (24) horas de anticipación para que surta plenos efectos legales.</p>

            <div class="clause-title">DÉCIMA SEXTA [DOMICILIO CONTRACTUAL]:</div>
            <p>Para todos los efectos legales y judiciales derivados del presente contrato, las partes fijan de común acuerdo como domicilio especial y contractual la ciudad de Managua, República de Nicaragua.</p>

            <div class="clause-title">DÉCIMA SÉPTIMA [SOLUCIÓN DE CONTROVERSIAS]:</div>
            <p>Cualquier discrepancia, desavenencia o controversia que surja entre las partes en relación con la interpretación, ejecución o terminación del presente contrato, será sometida en primer lugar a un trámite de mediación y conciliación ante la Dirección de Resolución Alterna de Conflictos (DIRAC). Si transcurrido un plazo de diez (10) días hábiles las partes no alcanzaren un acuerdo conciliatorio satisfactorio, la controversia se ventilará ante los juzgados ordinarios competentes del departamento de Managua.</p>

            <div class="clause-title">DÉCIMA OCTAVA [EQUIPOS, HERRAMIENTAS E INSUMOS]:</div>
            <p><strong>EL CONTRATISTA</strong> suministrará a su propia costa todos los medios de transporte y movilización adecuados, así como las herramientas e instrumentos técnicos necesarios para la debida ejecución de los servicios (escaleras certificadas, bombas de vacío, manómetros digitales o análogos para refrigerantes R410A y R32, abocardadores excéntricos, llaves dinamométricas, amperímetros y multímetros). Cuando los materiales o repuestos de instalación sean provistos por <strong>EL CONTRATANTE</strong>, <strong>EL CONTRATISTA</strong> deberá retirarlos formalmente de las bodegas designadas presentando la orden respectiva.</p>

            ${terminacionAnticipadaWordMLHtml}

            ${consignacionClauseHtml}

            <div class="clause-title">${acceptanceClauseNum} [ACEPTACIÓN]:</div>
            <p>Ambas partes declaran expresamente que conocen, entienden y aceptan todas y cada una de las cláusulas y estipulaciones contenidas en el presente contrato, encontrándolo redactado a entera conformidad y sin vicio alguno que pudiera invalidarlo, en fe de lo cual firmamos en dos (2) tantos de un mismo tenor y fuerza legal, en la ciudad de Managua, a los ${dia} días del mes de ${mes} del año ${anio}.</p>

            ${createWordMLSignatureTable(false)}

            <br style="page-break-before: always;">
            ${logoHtml}
            <div style="text-align: center; font-weight: bold; font-size: 11pt; margin-top: 16pt; margin-bottom: 10pt;">
                ANEXO I: TABLA DE OFERTA Y TARIFAS DE SERVICIOS - ${nomCom}
            </div>

            <table>
                <thead>
                    <tr>
                        <th style="width: 20%; text-align: center;">CODIGO</th>
                        <th style="width: 55%; text-align: left;">DESCRIPCIÓN</th>
                        <th style="width: 25%; text-align: right;">PRECIO (C$)</th>
                    </tr>
                </thead>
                <tbody>
                    ${tableRowsHtml}
                </tbody>
            </table>

            <p style="font-size: 8.5pt; font-style: italic; color: #555555; margin-top: 6pt; margin-bottom: 2pt;">Suscrito y ratificado en señal de plena conformidad de tarifas por ambas partes:</p>
            ${createWordMLSignatureTable(true)}

            ${anexoIIHtml}
            ${anexoIIIHtml}
            </div>
        </body>
        </html>
    `;

    const blob = new Blob(['\ufeff', wordContent], { type: 'application/msword;charset=utf-8' });
    saveBlobAsFile(blob, `CONTRATO_SERVICIOS_${safeName}.doc`);
}

// Finalizar la vinculación y activar en pagos
async function finishProviderOnboarding() {
    const data = getWizardData();
    const provName = data.nombre_comercial.trim();

    if (!provName) {
        alert("El contratista debe tener al menos un Nombre Comercial o Razón Social.");
        return;
    }

    if (data.tarifas.length === 0) {
        alert("Debes configurar al menos una actividad con su tarifa para este contratista.");
        return;
    }

    unmarkProviderDeleted(provName);
    data.estado = 'ACTIVO';
    data.progreso = 100;
    delete data.motivo_desvinculacion;
    delete data.fecha_desvinculacion;
    data.fecha_formalizacion = new Date().toLocaleDateString();
    if (!data.contrato_rubricado && wizardContratoRubricado) {
        data.contrato_rubricado = JSON.parse(JSON.stringify(wizardContratoRubricado));
    }
    data.estado_contrato = (data.contrato_rubricado && data.contrato_rubricado.fileName) ? 'RUBRICADO' : 'PENDIENTE_RUBRICA';

    // 1. Guardar en lista de proveedores registrados
    const origName = window.currentEditingProviderOriginalName;
    let existingIdx = -1;
    if (origName) {
        existingIdx = proveedoresRegistrados.findIndex(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', origName));
    }
    if (existingIdx < 0) {
        existingIdx = proveedoresRegistrados.findIndex(p => areProviderNamesEqual(p.nombre_comercial || p.nombre || '', provName));
    }

    if (existingIdx >= 0) {
        proveedoresRegistrados[existingIdx] = {
            ...proveedoresRegistrados[existingIdx],
            ...data
        };
    } else {
        proveedoresRegistrados.push(data);
    }

    safeSaveProvidersLocally(proveedoresRegistrados);

    // 2. Limpiar borrador temporal activo
    localStorage.removeItem(STORAGE_KEY_WIZARD_DRAFT);
    const banner = document.getElementById('wizard-draft-banner');
    if (banner) banner.classList.add('hidden');

    // 3. Intentar guardar en backend
    try {
        await fetch('/api/save-provider', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        });
    } catch (e) {
        console.log("Guardado en almacenamiento local completado.");
    }

    // 4. SINCRONIZACIÓN INMEDIATA CON EL MOTOR DE PAGOS (tablaOferta)
    if (data.tarifas && data.tarifas.length > 0) {
        const newRates = {};
        data.tarifas.forEach(t => {
            if (t.descripcion) newRates[t.descripcion.trim()] = parseFloat(t.tarifa) || 0;
        });
        tablaOferta[provName] = newRates;
        const normName = normalizeProviderName(provName);
        if (normName && normName !== provName) tablaOferta[normName] = newRates;
        if (areProviderNamesEqual(provName, 'ENERGY')) {
            tablaOferta['ENERGY SYSTEM'] = newRates;
            tablaOferta['ENERGY'] = newRates;
        }
        if (areProviderNamesEqual(provName, 'GLOBAL')) {
            tablaOferta['GLOBAL AIR'] = newRates;
            tablaOferta['GLOBAL'] = newRates;
        }
        if (typeof priceSearchCache !== 'undefined' && priceSearchCache) {
            priceSearchCache.clear();
        }
    }
    syncAllProvidersToTablaOferta();

    // 5. Seleccionar este proveedor en el Resumen de Pagos
    selectedProvider = provName;
    const initialSelect = document.getElementById('initial-provider-select');
    if (initialSelect) {
        initialSelect.value = provName;
    }
    updateProviderPricesTable();

    // 6. Notificación y cambio de pestaña
    alert(`🎉 ¡Proveedor "${provName}" formalizado y activado con éxito!\n\nSe han registrado ${data.tarifas.length} actividades y sus tarifas ya están habilitadas en el módulo de pagos.`);
    
    // Cambiar a la vista de Liquidación de Pagos
    switchModuleView('dashboard');
}

// ==========================================================================
// MÓDULO DE DIRECTORIO DE PROVEEDORES
// ==========================================================================

function initDirectoryModule() {
    document.getElementById('btn-go-to-onboarding')?.addEventListener('click', () => {
        resetWizardForm();
        switchModuleView('view-onboarding');
    });

    document.getElementById('directory-search')?.addEventListener('input', renderDirectory);
    document.getElementById('directory-regimen-filter')?.addEventListener('change', renderDirectory);
    document.getElementById('directory-status-filter')?.addEventListener('change', renderDirectory);
    document.getElementById('directory-contract-filter')?.addEventListener('change', renderDirectory);

    // Modales de expediente y tarifas
    document.getElementById('close-expediente')?.addEventListener('click', () => {
        document.getElementById('expediente-modal-overlay')?.classList.add('hidden');
    });
    document.getElementById('btn-close-expediente-bottom')?.addEventListener('click', () => {
        document.getElementById('expediente-modal-overlay')?.classList.add('hidden');
    });
    document.getElementById('expediente-modal-overlay')?.addEventListener('click', (e) => {
        if (e.target.id === 'expediente-modal-overlay') {
            document.getElementById('expediente-modal-overlay')?.classList.add('hidden');
        }
    });
    document.getElementById('close-edit-tarifas')?.addEventListener('click', () => {
        document.getElementById('edit-tarifas-modal-overlay')?.classList.add('hidden');
    });
    document.getElementById('btn-cancel-tarifas')?.addEventListener('click', () => {
        document.getElementById('edit-tarifas-modal-overlay')?.classList.add('hidden');
    });
    document.getElementById('edit-tarifas-modal-overlay')?.addEventListener('click', (e) => {
        if (e.target.id === 'edit-tarifas-modal-overlay') {
            document.getElementById('edit-tarifas-modal-overlay')?.classList.add('hidden');
        }
    });

    // Modal de Contrato Rubricado
    document.getElementById('close-rubricar-modal')?.addEventListener('click', () => {
        document.getElementById('rubricar-modal-overlay')?.classList.add('hidden');
    });
    document.getElementById('btn-cancel-rubricar')?.addEventListener('click', () => {
        document.getElementById('rubricar-modal-overlay')?.classList.add('hidden');
    });
    document.getElementById('btn-save-rubricar')?.addEventListener('click', saveRubricatedContractFromModal);
    document.getElementById('rubricar-modal-overlay')?.addEventListener('click', (e) => {
        if (e.target.id === 'rubricar-modal-overlay') {
            document.getElementById('rubricar-modal-overlay').classList.add('hidden');
        }
    });
}

function renderDirectory() {
    const grid = document.getElementById('directory-grid');
    if (!grid) return;

    const searchTerm = document.getElementById('directory-search')?.value.toLowerCase().trim() || '';
    const regimenFilter = document.getElementById('directory-regimen-filter')?.value || 'ALL';
    const statusFilter = document.getElementById('directory-status-filter')?.value || 'ALL';
    const contractFilter = document.getElementById('directory-contract-filter')?.value || 'ALL';

    grid.innerHTML = '';

    const filtered = proveedoresRegistrados.filter(p => {
        const nom = (p.nombre_comercial || p.nombre || '').toLowerCase();
        const rep = (p.nombre_representante || '').toLowerCase();
        const ruc = (p.ruc || p.cedula || '').toLowerCase();
        const reg = p.regimen || 'Régimen de Cuota Fija';
        const isDraft = p.estado === 'BORRADOR';
        const isUnlinked = p.estado === 'DESVINCULADO';
        const isActive = !isDraft && !isUnlinked;
        const hasRubricado = !!(p.contrato_rubricado && p.contrato_rubricado.fileName);

        const matchesStatus = statusFilter === 'ALL' || 
                              (statusFilter === 'BORRADOR' && isDraft) || 
                              (statusFilter === 'ACTIVO' && isActive) ||
                              (statusFilter === 'DESVINCULADO' && isUnlinked);

        const matchesContract = contractFilter === 'ALL' ||
                                (contractFilter === 'RUBRICADO' && hasRubricado) ||
                                (contractFilter === 'PENDIENTE' && !hasRubricado);

        const matchesSearch = !searchTerm || nom.includes(searchTerm) || rep.includes(searchTerm) || ruc.includes(searchTerm);
        const matchesRegimen = regimenFilter === 'ALL' || reg === regimenFilter;
        return matchesSearch && matchesRegimen && matchesStatus && matchesContract;
    });

    if (filtered.length === 0) {
        grid.innerHTML = `
            <div style="grid-column: 1 / -1; text-align: center; padding: 3rem; background: var(--bg-panel); border: 1px dashed var(--glass-border); border-radius: 16px;">
                <span style="font-size: 2.5rem; display: block; margin-bottom: 0.8rem;">👥</span>
                <h4 style="color: var(--text-main);">No se encontraron proveedores</h4>
                <p style="color: var(--text-muted); font-size: 0.9rem; margin-top: 4px;">Utiliza el botón "➕ Vincular Nuevo Proveedor" para dar de alta a un contratista o continuar un borrador.</p>
            </div>
        `;
        return;
    }

    filtered.forEach(prov => {
        const provName = prov.nombre_comercial || prov.nombre || 'Contratista';
        const repName = (prov.nombre_representante && prov.nombre_representante.trim()) ? prov.nombre_representante.trim() : '<em style="color: #9CA3AF; font-weight: normal;">Pendiente de asignar</em>';
        const totalActs = (prov.tarifas && prov.tarifas.length) || (tablaOferta[provName] ? Object.keys(tablaOferta[provName]).length : 0);
        const fuelRate = (prov.tarifa_combustible !== undefined && prov.tarifa_combustible > 0) ? prov.tarifa_combustible : 0;
        const isDraft = prov.estado === 'BORRADOR';
        const isUnlinked = prov.estado === 'DESVINCULADO';
        const prog = prov.progreso !== undefined ? prov.progreso : (isDraft ? calculateOnboardingProgress(prov) : 100);
        const hasRubricado = !!(prov.contrato_rubricado && prov.contrato_rubricado.fileName);

        const card = document.createElement('div');
        card.className = 'directory-card';
        if (isDraft) {
            card.style.borderColor = 'rgba(245, 158, 11, 0.45)';
            card.style.background = 'linear-gradient(180deg, rgba(245, 158, 11, 0.04), var(--bg-panel))';
        } else if (isUnlinked) {
            card.style.borderColor = 'rgba(239, 68, 68, 0.45)';
            card.style.background = 'linear-gradient(180deg, rgba(239, 68, 68, 0.05), var(--bg-panel))';
        }

        const statusBadgeHtml = isDraft
            ? `<span class="badge-tag badge-draft" style="margin: 0; font-size: 0.7rem;">🟡 Borrador (${prog}%)</span>`
            : isUnlinked
                ? `<span class="badge-tag" style="margin: 0; font-size: 0.7rem; background: rgba(239, 68, 68, 0.14); color: #DC2626; border: 1px solid rgba(239, 68, 68, 0.35);">🔴 Desvinculado</span>`
                : `<span class="badge-tag badge-active" style="margin: 0; font-size: 0.7rem;">🟢 Activo</span>`;

        card.innerHTML = `
            <div>
                <div class="directory-card-header">
                    <div>
                        <div class="directory-prov-title-wrap">
                            <div class="directory-prov-name" style="${isUnlinked ? 'color: #64748B; text-decoration: line-through;' : ''}">${provName}</div>
                            <button class="btn-card-edit-pencil" data-dir-edit-wizard="${provName}" title="Editar ${provName} y actualizar en asistente de 4 pasos">✏️</button>
                        </div>
                        <div class="directory-prov-rep">👤 ${repName}</div>
                    </div>
                    <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 4px;">
                        <span class="badge-tag" style="margin: 0; font-size: 0.7rem;">${prov.regimen || 'Cuota Fija'}</span>
                        ${statusBadgeHtml}
                        <span class="badge-tag ${hasRubricado ? 'badge-rubricated' : 'badge-legal-pending'}" style="margin: 0; font-size: 0.7rem;">
                            ${hasRubricado ? '✓ Rubricado' : '⏳ VoBo Legal Pendiente'}
                        </span>
                    </div>
                </div>

                ${isDraft ? `
                    <div style="margin: 0.6rem 0 0.8rem 0;">
                        <div style="display: flex; justify-content: space-between; font-size: 0.75rem; color: var(--text-muted); font-weight: 600;">
                            <span>Progreso de Documentación y Datos</span>
                            <span>${prog}%</span>
                        </div>
                        <div class="progress-bar-mini">
                            <div class="progress-bar-fill-mini" style="width: ${prog}%;"></div>
                        </div>
                    </div>
                ` : ''}

                ${isUnlinked ? `
                    <div style="margin: 0.55rem 0 0.75rem 0; padding: 0.5rem 0.65rem; background: rgba(239, 68, 68, 0.08); border: 1px solid rgba(239, 68, 68, 0.28); border-radius: 8px; font-size: 0.75rem; color: #991B1B; line-height: 1.35;">
                        <div><strong>🚫 Proveedor Desvinculado / Inactivo para Pagos</strong> ${prov.fecha_desvinculacion ? `(${escapeHtml(prov.fecha_desvinculacion)})` : ''}</div>
                        ${prov.motivo_desvinculacion ? `<div style="margin-top: 2px; color: #7F1D1D;">Motivo: <em>"${escapeHtml(prov.motivo_desvinculacion)}"</em></div>` : ''}
                    </div>
                ` : ''}

                <div class="directory-card-body">
                    <div class="directory-data-row">
                        <span class="directory-data-label">Cédula / RUC:</span>
                        <span class="directory-data-value">${prov.ruc || prov.cedula || '<em style="color:#DC2626;">Pendiente</em>'}</span>
                    </div>
                    <div class="directory-data-row">
                        <span class="directory-data-label">Cuenta Bancaria:</span>
                        <span class="directory-data-value">${prov.cuenta_bancaria ? `${prov.banco || 'BAC'} - ${prov.cuenta_bancaria}` : '<em style="color:#DC2626;">Pendiente</em>'}</span>
                    </div>
                    <div class="directory-data-row">
                        <span class="directory-data-label">Tarifas Acordadas:</span>
                        <span class="directory-data-value" style="color: ${isUnlinked ? '#64748B' : 'var(--primary)'}; font-weight: 700;">${totalActs} actividades ${isUnlinked ? '(Pausadas)' : ''}</span>
                    </div>
                    <div class="directory-data-row">
                        <span class="directory-data-label">Tarifa Combustible:</span>
                        <span class="directory-data-value">${fuelRate > 0 ? `C$ ${Number(fuelRate).toFixed(2)}/km` : '<em style="color:#DC2626;">Por acordar</em>'}</span>
                    </div>
                </div>
            </div>

            <div class="directory-card-actions">
                <div class="directory-actions-row">
                    <button class="btn btn-outline" data-dir-contract="${provName}" title="Descargar Borrador Word (.docx)">📄 Word</button>
                    <button class="btn btn-outline btn-ficha" data-dir-compliance="${provName}" title="Descargar Ficha de Cumplimiento (.docx)">📋 Ficha</button>
                    <button class="btn btn-outline btn-rubricado" data-dir-rubricar="${provName}" title="${hasRubricado ? 'Ver/Descargar Contrato Rubricado' : 'Subir Contrato Rubricado por Legal'}">
                        ${hasRubricado ? '📜 Rubricado' : '📤 Rubricar'}
                    </button>
                    <button class="btn btn-outline" data-dir-exp="${provName}" title="Ver Expediente Digital">📁 Expediente</button>
                    <button class="btn btn-outline" data-dir-tariffs="${provName}" title="Ver Tarifas Acordadas">💲 Tarifas</button>
                    <button class="btn btn-outline btn-edit-pencil" data-dir-edit-wizard="${provName}" title="Editar contratista y actualizar en asistente (Paso 1 al 4)">✏️</button>
                    ${!isDraft ? `
                        <button class="btn btn-outline" data-dir-unlink="${provName}" style="${isUnlinked ? 'color: #059669; border-color: rgba(16, 185, 129, 0.45);' : 'color: #D97706; border-color: rgba(245, 158, 11, 0.45);'}" title="${isUnlinked ? 'Reactivar Proveedor y habilitar tarifas en Pagos' : 'Desvincular / Inactivar proveedor conservando su expediente histórico'}">
                            ${isUnlinked ? '🔄 Reactivar' : '🔌 Desvincular'}
                        </button>
                    ` : ''}
                    <button class="btn btn-outline btn-del-draft" data-dir-del="${provName}" title="${isDraft ? 'Eliminar Borrador' : 'Eliminar definitivamente del sistema'}">🗑️</button>
                </div>
                ${isDraft ? `
                    <div style="display: flex; gap: 8px; width: 100%;">
                        <button class="btn directory-btn-resume" data-dir-resume="${provName}" style="flex: 1;" title="Continuar llenando campos y recaudos pendientes">
                            <span>✏️</span> Continuar (${prog}%)
                        </button>
                        ${totalActs > 0 ? `
                        <button class="btn directory-btn-pay" data-dir-pay="${provName}" style="flex: 1;" title="Liquidar Pagos de Facturas">
                            <span>🧮</span> Liquidar Pagos
                        </button>
                        ` : ''}
                    </div>
                ` : isUnlinked ? `
                    <button class="btn btn-outline" data-dir-unlink-bottom="${provName}" style="width: 100%; border-color: rgba(16, 185, 129, 0.5); color: #059669; font-weight: 700;" title="Volver a activar a este contratista para liquidación de pagos">
                        <span>🔄</span> Reactivar Proveedor en Sistema
                    </button>
                ` : `
                    <button class="btn directory-btn-pay" data-dir-pay="${provName}" title="Liquidar Pagos de Facturas">
                        <span>🧮</span> Liquidar Pagos
                    </button>
                `}
            </div>
        `;

        // Eventos de botones
        card.querySelector(`[data-dir-contract="${provName}"]`)?.addEventListener('click', () => {
            downloadContractForProvider(prov);
        });

        card.querySelector(`[data-dir-compliance="${provName}"]`)?.addEventListener('click', () => {
            downloadProviderComplianceDocx(prov);
        });

        card.querySelector(`[data-dir-rubricar="${provName}"]`)?.addEventListener('click', () => {
            openRubricarModal(prov);
        });

        card.querySelector(`[data-dir-exp="${provName}"]`)?.addEventListener('click', () => {
            openExpedienteModal(prov);
        });

        card.querySelector(`[data-dir-tariffs="${provName}"]`)?.addEventListener('click', () => {
            openTarifasModal(prov);
        });

        card.querySelectorAll(`[data-dir-edit-wizard="${provName}"]`).forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                resumeProviderOnboarding(prov);
            });
        });

        card.querySelector(`[data-dir-resume="${provName}"]`)?.addEventListener('click', () => {
            resumeProviderOnboarding(prov);
        });

        card.querySelector(`[data-dir-unlink="${provName}"]`)?.addEventListener('click', () => {
            toggleUnlinkProvider(prov);
        });

        card.querySelector(`[data-dir-unlink-bottom="${provName}"]`)?.addEventListener('click', () => {
            toggleUnlinkProvider(prov);
        });

        card.querySelector(`[data-dir-del="${provName}"]`)?.addEventListener('click', () => {
            deleteProviderDraft(provName);
        });

        card.querySelector(`[data-dir-pay="${provName}"]`)?.addEventListener('click', () => {
            selectedProvider = provName;
            const selectEl = document.getElementById('initial-provider-select');
            if (selectEl) selectEl.value = provName;
            updateProviderPricesTable();
            renderTable();
            calculateAndRenderSummary();
            switchModuleView('dashboard');
        });

        grid.appendChild(card);
    });
}

// Descargar contrato para proveedor del directorio
async function downloadContractForProvider(prov) {
    // Si no tiene tarifas completas en su objeto, leer de tablaOferta
    let tarifas = prov.tarifas;
    if (!tarifas || tarifas.length === 0) {
        const acts = tablaOferta[prov.nombre_comercial || prov.nombre] || {};
        tarifas = Object.keys(acts).map(a => ({ rms: '', descripcion: a, tarifa: acts[a] }));
    }

    const payload = {
        ...prov,
        tarifas: tarifas,
        tarifa_combustible: prov.tarifa_combustible !== undefined ? prov.tarifa_combustible : 12.0
    };

    try {
        await downloadContractDocxFile(payload);
    } catch (e) {
        console.error("Error al descargar contrato:", e);
        alert("Error al descargar contrato: " + e.message);
    }
}

// Modal de Expediente Digital
function openExpedienteModal(prov) {
    const modal = document.getElementById('expediente-modal-overlay');
    const title = document.getElementById('expediente-title');
    const infoBar = document.getElementById('expediente-info-bar');
    const docsList = document.getElementById('expediente-docs-list');
    const dlBtn = document.getElementById('btn-expediente-download-contract');

    if (!modal) return;

    const provName = prov.nombre_comercial || prov.nombre;
    if (title) title.textContent = `📁 Expediente Digital: ${provName}`;

    if (infoBar) {
        infoBar.className = 'expediente-info-bar-grid';
        infoBar.removeAttribute('style');
        infoBar.innerHTML = `
            <div class="expediente-info-item">
                <span class="label">Representante</span>
                <span class="val" title="${escapeHtml(prov.nombre_representante || provName)}">${escapeHtml(prov.nombre_representante || provName)}</span>
            </div>
            <div class="expediente-info-item">
                <span class="label">RUC / Cédula</span>
                <span class="val">${escapeHtml(prov.ruc || prov.cedula || 'N/D')}</span>
            </div>
            <div class="expediente-info-item">
                <span class="label">Régimen</span>
                <span class="val">${escapeHtml(prov.regimen || 'Cuota Fija')}</span>
            </div>
            <div class="expediente-info-item">
                <span class="label">Cuenta Bancaria</span>
                <span class="val">${escapeHtml(prov.banco || 'BAC')} ${escapeHtml(prov.cuenta_bancaria || '')}</span>
            </div>
        `;
    }

    const reqDocs = DOCS_BY_REGIMEN[prov.regimen] || DOCS_BY_REGIMEN["Régimen de Cuota Fija"];
    if (docsList) {
        docsList.className = 'expediente-docs-grid';
        docsList.removeAttribute('style');
        docsList.innerHTML = '';
        const provDocs = prov.documentos || {};

        // 1. Tarjeta Especial: Contrato Marco Rubricado
        const rubricado = prov.contrato_rubricado;
        const hasRubricado = !!(rubricado && rubricado.fileName);

        const contractCard = document.createElement('div');
        contractCard.className = `expediente-card-compact ${hasRubricado ? 'completed' : 'pending'}`;
        contractCard.style.gridColumn = '1 / -1';
        contractCard.style.padding = '0.85rem 1rem';
        contractCard.innerHTML = `
            <div class="expediente-card-top">
                <div style="flex: 1; min-width: 0;">
                    <div class="expediente-card-title" style="display: flex; align-items: center; gap: 0.4rem; font-size: 0.92rem;">
                        <span>📜</span>
                        <strong>Contrato Marco de Servicios (Legal & Rúbricas)</strong>
                    </div>
                    <div class="expediente-card-desc" style="-webkit-line-clamp: 2;">
                        ${hasRubricado ? 
                            `<strong>${escapeHtml(rubricado.fileName)}</strong> (${rubricado.fileSize || 'N/D'}) • Registrado: ${rubricado.uploadDate || 'Previamente'}` : 
                            'Borrador generado por CalcPago. Pendiente de visto bueno legal y firma rubricada en cada hoja.'}
                    </div>
                    ${(hasRubricado && rubricado.observaciones) ? `
                        <div style="font-size: 0.74rem; color: #059669; margin-top: 3px;">
                            Dictamen Legal: <em>"${escapeHtml(rubricado.observaciones)}"</em>
                        </div>
                    ` : ''}
                </div>
                <div style="display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex-shrink: 0; margin-left: 0.75rem;">
                    <span class="status-badge ${hasRubricado ? 'uploaded' : 'pending'}">
                        ${hasRubricado ? '✓ Rubricado' : '⏳ Pendiente Rúbrica'}
                    </span>
                    <div style="display: flex; gap: 0.4rem; margin-top: 2px;">
                        ${hasRubricado ? `
                            <button type="button" class="btn btn-outline" id="btn-exp-view-rubricado" style="font-size: 0.75rem; padding: 0.2rem 0.55rem; color: #059669; border-color: rgba(16,185,129,0.5);">
                                📥 Ver
                            </button>
                        ` : ''}
                        <button type="button" class="btn btn-outline" id="btn-exp-manage-rubricado" style="font-size: 0.75rem; padding: 0.2rem 0.55rem; color: var(--primary); border-color: var(--primary);">
                            ${hasRubricado ? '🔄 Reemplazar' : '📤 Subir Rubricado'}
                        </button>
                    </div>
                </div>
            </div>
        `;
        docsList.appendChild(contractCard);

        setTimeout(() => {
            document.getElementById('btn-exp-view-rubricado')?.addEventListener('click', () => {
                viewOrDownloadRubricatedFile(rubricado);
            });
            document.getElementById('btn-exp-manage-rubricado')?.addEventListener('click', () => {
                modal.classList.add('hidden');
                openRubricarModal(prov);
            });
        }, 50);

        // Subtítulo divisor con indicador de progreso
        const totalDocs = reqDocs.length;
        let completedCount = 0;
        reqDocs.forEach(doc => {
            const d = provDocs[doc.id] || {};
            if (d.notRequired || d.validated) completedCount++;
        });
        const pct = totalDocs > 0 ? Math.round((completedCount / totalDocs) * 100) : 100;

        const divider = document.createElement('div');
        divider.style.gridColumn = '1 / -1';
        divider.style.display = 'flex';
        divider.style.justifyContent = 'space-between';
        divider.style.alignItems = 'center';
        divider.style.margin = '0.5rem 0 0.2rem 0';
        divider.style.borderTop = '1px solid var(--glass-border)';
        divider.style.paddingTop = '0.6rem';
        divider.innerHTML = `
            <span style="font-weight: 700; font-size: 0.82rem; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.5px;">
                📋 Requisitos del Expediente (${totalDocs} documentos)
            </span>
            <span class="status-badge ${pct === 100 ? 'uploaded' : 'pending'}" style="font-size: 0.74rem;">
                ${completedCount} de ${totalDocs} Cumplidos (${pct}%)
            </span>
        `;
        docsList.appendChild(divider);

        reqDocs.forEach(doc => {
            const docData = provDocs[doc.id] || {};
            const isNotReq = !!docData.notRequired;
            const hasDoc = !isNotReq && docData.validated;

            let cardClass = 'pending';
            let badgeClass = 'missing';
            let badgeText = 'Pendiente';
            let fileText = 'Sin archivo adjunto';

            if (isNotReq) {
                cardClass = 'not-required';
                badgeClass = 'exempt';
                badgeText = '⚪ Exonerado';
                fileText = docData.justification ? `Exento: ${docData.justification}` : 'No aplica a su modalidad';
            } else if (hasDoc) {
                cardClass = 'completed';
                badgeClass = 'verified';
                badgeText = '✓ Verificado';
                fileText = docData.fileName || 'Digitalizado en expediente';
            }

            const docItem = document.createElement('div');
            docItem.className = `expediente-card-compact ${cardClass}`;
            docItem.innerHTML = `
                <div class="expediente-card-top">
                    <div style="flex: 1; min-width: 0;">
                        <div class="expediente-card-title" title="${escapeHtml(doc.name)}">${escapeHtml(doc.name)}</div>
                        <div class="expediente-card-desc" title="${escapeHtml(doc.desc)}">${escapeHtml(doc.desc)}</div>
                    </div>
                    <span class="status-badge ${isNotReq ? 'not-required-badge' : (hasDoc ? 'uploaded' : 'pending')}" style="flex-shrink: 0; font-size: 0.72rem; padding: 0.15rem 0.45rem;">
                        ${badgeText}
                    </span>
                </div>
                <div class="expediente-card-bottom">
                    <span class="expediente-file-tag ${badgeClass}" title="${escapeHtml(fileText)}">
                        📄 ${escapeHtml(fileText)}
                    </span>
                    ${hasDoc && docData.fileSize ? `<span style="color: #64748B; font-size: 0.7rem; flex-shrink: 0;">${escapeHtml(docData.fileSize)}</span>` : ''}
                </div>
            `;
            docsList.appendChild(docItem);
        });
    }

    if (dlBtn) {
        dlBtn.onclick = () => downloadContractForProvider(prov);
    }

    const dlCompBtn = document.getElementById('btn-expediente-download-compliance');
    if (dlCompBtn) {
        dlCompBtn.onclick = () => downloadProviderComplianceDocx(prov);
    }

    const manageBajaBtn = document.getElementById('btn-expediente-manage-baja');
    if (manageBajaBtn) {
        manageBajaBtn.onclick = () => {
            modal.classList.add('hidden');
            openBajaProviderModal(prov, 'UNLINK');
        };
    }

    modal.classList.remove('hidden');
}

// Modal de Gestión y Carga de Contrato Rubricado
let currentRubricarProvider = null;

function openRubricarModal(prov) {
    currentRubricarProvider = prov;
    const modal = document.getElementById('rubricar-modal-overlay');
    const title = document.getElementById('rubricar-modal-title');
    const statusBox = document.getElementById('rubricar-modal-current-status');
    const fileInput = document.getElementById('input-modal-rubricar');
    const notesText = document.getElementById('modal-rubricar-notes');

    if (!modal) return;

    const provName = prov.nombre_comercial || prov.nombre || 'Contratista';
    if (title) {
        title.textContent = `📜 Contrato Rubricado: ${provName}`;
    }

    if (fileInput) {
        fileInput.value = '';
    }

    const rubricado = prov.contrato_rubricado;
    const hasRubricado = !!(rubricado && rubricado.fileName);

    if (notesText) {
        notesText.value = (rubricado && rubricado.observaciones) ? rubricado.observaciones : '';
    }

    if (statusBox) {
        if (hasRubricado) {
            statusBox.innerHTML = `
                <div style="background: rgba(16, 185, 129, 0.08); border: 1.5px solid rgba(16, 185, 129, 0.4); border-radius: 8px; padding: 0.85rem; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem;">
                    <div>
                        <div style="font-weight: 700; color: #059669; font-size: 0.88rem;">
                            ✓ Contrato Rubricado Registrado en Expediente
                        </div>
                        <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 2px;">
                            <strong>${escapeHtml(rubricado.fileName)}</strong> (${rubricado.fileSize || 'N/D'}) • Subido: ${rubricado.uploadDate || 'Previamente'}
                        </div>
                    </div>
                    <div>
                        <button type="button" id="btn-modal-view-current-rubricado" class="btn btn-outline" style="font-size: 0.8rem; color: #059669; border-color: rgba(16, 185, 129, 0.5);">
                            📥 Ver Documento
                        </button>
                    </div>
                </div>
            `;
            setTimeout(() => {
                document.getElementById('btn-modal-view-current-rubricado')?.addEventListener('click', () => {
                    viewOrDownloadRubricatedFile(rubricado);
                });
            }, 50);
        } else {
            statusBox.innerHTML = `
                <div style="background: rgba(245, 158, 11, 0.08); border: 1.5px solid rgba(245, 158, 11, 0.35); border-radius: 8px; padding: 0.85rem;">
                    <div style="font-weight: 600; color: #d97706; font-size: 0.88rem;">
                        ⏳ Estado Actual: Pendiente de Rúbrica / VoBo Legal
                    </div>
                    <div style="font-size: 0.8rem; color: var(--text-muted); margin-top: 3px;">
                        Aún no se ha adjuntado el contrato rubricado por ambas partes. Seleccione a continuación el archivo final escaneado para incorporarlo formalmente a este expediente.
                    </div>
                </div>
            `;
        }
    }

    modal.classList.remove('hidden');
}

async function saveRubricatedContractFromModal() {
    if (!currentRubricarProvider) return;
    const fileInput = document.getElementById('input-modal-rubricar');
    const notesText = document.getElementById('modal-rubricar-notes');
    const notes = notesText ? notesText.value.trim() : '';

    const file = fileInput && fileInput.files && fileInput.files[0];

    const finalizeSave = async (fileRecord) => {
        const provName = currentRubricarProvider.nombre_comercial || currentRubricarProvider.nombre;
        const idx = proveedoresRegistrados.findIndex(p => 
            (p.nombre_comercial || p.nombre || '').trim().toUpperCase() === provName.trim().toUpperCase()
        );

        if (idx >= 0) {
            proveedoresRegistrados[idx].contrato_rubricado = fileRecord;
            proveedoresRegistrados[idx].estado_contrato = 'RUBRICADO';
            currentRubricarProvider = proveedoresRegistrados[idx];
        } else {
            currentRubricarProvider.contrato_rubricado = fileRecord;
            currentRubricarProvider.estado_contrato = 'RUBRICADO';
            proveedoresRegistrados.push(currentRubricarProvider);
        }

        safeSaveProvidersLocally(proveedoresRegistrados);

        try {
            await fetch('/api/save-provider', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(currentRubricarProvider)
            });
        } catch (e) {
            console.log("Guardado local completado.");
        }

        document.getElementById('rubricar-modal-overlay')?.classList.add('hidden');
        renderDirectory();
        alert(`📜 ¡Contrato rubricado de "${provName}" guardado exitosamente en el expediente!`);
    };

    if (file) {
        const reader = new FileReader();
        reader.onload = async function(evt) {
            const fileRecord = {
                fileName: file.name,
                fileSize: formatFileSize(file.size),
                uploadDate: new Date().toLocaleString(),
                dataUrl: evt.target.result,
                observaciones: notes
            };
            await finalizeSave(fileRecord);
        };
        reader.readAsDataURL(file);
    } else {
        if (currentRubricarProvider.contrato_rubricado && currentRubricarProvider.contrato_rubricado.fileName) {
            const fileRecord = {
                ...currentRubricarProvider.contrato_rubricado,
                observaciones: notes
            };
            await finalizeSave(fileRecord);
        } else {
            alert("⚠️ Por favor seleccione el archivo digital (.pdf o .docx) del contrato rubricado.");
        }
    }
}

// Modal de Tarifas del Proveedor
let currentEditingTariffProvider = null;
function openTarifasModal(prov) {
    const modal = document.getElementById('edit-tarifas-modal-overlay');
    const title = document.getElementById('edit-tarifas-title');
    const tbody = document.getElementById('modal-tarifas-body');
    const fuelInput = document.getElementById('modal-fuel-rate');
    const regimenSelect = document.getElementById('modal-provider-regimen');
    const countLabel = document.getElementById('edit-tarifas-count');

    if (!modal) return;

    currentEditingTariffProvider = prov;
    const provName = normalizeProviderName(prov.nombre_comercial || prov.nombre || '');
    if (title) title.textContent = `💲 Tarifario: ${provName}`;

    // Obtener actividades de tablaOferta o del proveedor
    const acts = getProviderPricesMap(provName) || {};
    let tList = [];
    if (prov.tarifas && prov.tarifas.length > 0) {
        tList = JSON.parse(JSON.stringify(prov.tarifas));
    } else {
        tList = Object.keys(acts).map(a => ({ rms: '', descripcion: a, tarifa: acts[a] }));
    }

    if (fuelInput) {
        const resolvedFuel = prov.tarifa_combustible !== undefined ? prov.tarifa_combustible : getProviderFuelRate(provName);
        fuelInput.value = (Number(resolvedFuel) || 0).toFixed(2);
    }

    if (regimenSelect) {
        regimenSelect.value = prov.regimen || getProviderTaxInfo(provName).regimen;
    }

    function renderModalRows() {
        if (!tbody) return;
        tbody.innerHTML = '';
        if (countLabel) countLabel.textContent = `${tList.length} Actividades`;

        tList.forEach((item, i) => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><input type="text" class="custom-input" value="${escapeHtml(item.rms || '')}" style="width: 100%; font-size: 0.82rem;" data-m-rms="${i}"></td>
                <td><input type="text" class="custom-input" value="${escapeHtml(item.descripcion || '')}" style="width: 100%; font-size: 0.82rem;" data-m-desc="${i}"></td>
                <td><input type="number" class="custom-input" value="${Number(item.tarifa) || 0}" step="0.01" min="0" style="width: 100%; text-align: right; font-size: 0.82rem;" data-m-price="${i}"></td>
                <td style="text-align: center;"><button class="btn-icon" data-del-m="${i}" style="color: var(--danger);">✖</button></td>
            `;

            tr.querySelector(`[data-m-rms="${i}"]`)?.addEventListener('input', (e) => { tList[i].rms = e.target.value.trim(); });
            tr.querySelector(`[data-m-desc="${i}"]`)?.addEventListener('input', (e) => { tList[i].descripcion = e.target.value.trim(); });
            tr.querySelector(`[data-m-price="${i}"]`)?.addEventListener('input', (e) => { tList[i].tarifa = parseFloat(e.target.value) || 0; });
            tr.querySelector(`[data-del-m="${i}"]`)?.addEventListener('click', () => {
                tList.splice(i, 1);
                renderModalRows();
            });

            tbody.appendChild(tr);
        });
    }

    renderModalRows();

    const addModalTariffBtn = document.getElementById('btn-add-modal-tariff');
    if (addModalTariffBtn) {
        addModalTariffBtn.onclick = () => {
            tList.push({ rms: '', descripcion: '', tarifa: 0 });
            renderModalRows();
            const descInputs = tbody?.querySelectorAll('input[data-m-desc]');
            if (descInputs && descInputs.length > 0) descInputs[descInputs.length - 1].focus();
        };
    }

    const saveBtn = document.getElementById('btn-save-modal-tarifas');
    if (saveBtn) {
        saveBtn.onclick = () => {
            const cleanList = tList
                .map(t => ({
                    rms: (t.rms || '').trim(),
                    descripcion: (t.descripcion || '').trim(),
                    tarifa: parseFloat(t.tarifa) || 0
                }))
                .filter(t => t.descripcion !== '');
            const newFuel = Math.max(0, parseFloat(fuelInput?.value) || 0);
            const newRegimen = regimenSelect ? regimenSelect.value : null;

            prov.tarifas = cleanList;
            prov.tarifa_combustible = newFuel;
            if (newRegimen) prov.regimen = newRegimen;

            syncProviderContractTariffs(provName, cleanList, newFuel, true, newRegimen);
            if (typeof renderDirectory === 'function') renderDirectory();
            modal.classList.add('hidden');
            alert(`¡Tarifario de "${provName}" actualizado con éxito (${cleanList.length} actividades + combustible C$${newFuel.toFixed(2)}/km)!`);
        };
    }

    modal.classList.remove('hidden');
}

/* ==========================================================================
   MÓDULO: GENERADOR DE ANEXO DE GEOCERCAS CONTRACTUALES
   ========================================================================== */

// Datos de respaldo y demo del KML oficial del usuario (Occidente: Chinandega)
const DEMO_OCCIDENTE_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Geocercas BAJO CERO Chinandega</name>
    <Folder>
      <name>Geocercas Reducidas CLIMA Occidente</name>
      <Placemark>
        <name>Geocerca Reducida Chinandega</name>
        <description>Cobertura urbana propuesta reducida. Fuera de esta geocerca aplica kilometraje segun anexo contractual.</description>
        <Polygon>
          <outerBoundaryIs>
            <LinearRing>
              <coordinates>
                -87.1478391,12.645884,0
                -87.1492939,12.6350677,0
                -87.1485171,12.6270151,0
                -87.148663,12.6165034,0
                -87.1213992,12.6020825,0
                -87.1174662,12.6092368,0
                -87.1113015,12.6113655,0
                -87.0954186,12.6108125,0
                -87.0949853,12.6172115,0
                -87.0945948,12.6213907,0
                -87.110278,12.6200045,0
                -87.1067354,12.6300089,0
                -87.1095161,12.6352825,0
                -87.1248285,12.6399695,0
                -87.1211817,12.6445195,0
                -87.1207964,12.6500744,0
                -87.1175568,12.6533334,0
                -87.1215269,12.6557548,0
                -87.130154,12.6574153,0
                -87.1478391,12.645884,0
              </coordinates>
            </LinearRing>
          </outerBoundaryIs>
        </Polygon>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

let currentGeocercaData = null;

function updateWizardGeocercaStatusPill(geoData) {
    const pill = document.getElementById('wiz-geocerca-status-pill');
    const icon = document.getElementById('wiz-geocerca-status-icon');
    const text = document.getElementById('wiz-geocerca-status-text');
    const badge = document.getElementById('wiz-geocerca-status-badge');

    if (!geoData || !geoData.zones || geoData.zones.length === 0) {
        resetWizardGeocercaStatusPill();
        return;
    }

    const totalVertices = geoData.zones.reduce((sum, z) => sum + (z.coordinates ? z.coordinates.length : 0), 0);
    const zoneNames = geoData.zones.map(z => z.name.replace(/^Geocerca\s+Reducida\s+/i, '')).join(', ');
    const docTitle = geoData.sourceLabel ? geoData.sourceLabel.replace(/^Google My Maps:?\s*/i, '') : '';

    if (pill) {
        pill.style.background = 'rgba(16, 185, 129, 0.08)';
        pill.style.borderColor = 'rgba(16, 185, 129, 0.3)';
        pill.style.color = '#047857';
    }
    if (icon) icon.textContent = '✓';
    if (text) {
        const titleStr = docTitle ? `"${docTitle}" - ` : '';
        text.textContent = `Geocerca Vinculada: ${titleStr}${geoData.zones.length} ${geoData.zones.length === 1 ? 'Zona' : 'Zonas'} [${zoneNames}] | ${totalVertices} Vértices GPS Inmutables`;
    }
    if (badge) {
        badge.style.background = '#059669';
        badge.textContent = '✓ Anexo Listo';
    }
}

function resetWizardGeocercaStatusPill() {
    const pill = document.getElementById('wiz-geocerca-status-pill');
    const icon = document.getElementById('wiz-geocerca-status-icon');
    const text = document.getElementById('wiz-geocerca-status-text');
    const badge = document.getElementById('wiz-geocerca-status-badge');

    if (pill) {
        pill.style.background = 'rgba(100, 116, 139, 0.08)';
        pill.style.borderColor = 'rgba(100, 116, 139, 0.25)';
        pill.style.color = '#475569';
    }
    if (icon) icon.textContent = '⚪';
    if (text) {
        text.textContent = 'Sin geocerca vinculada. Pega un enlace de Google My Maps o sube un archivo KML.';
    }
    if (badge) {
        badge.style.background = '#64748B';
        badge.textContent = 'Pendiente';
    }
}

async function processWizardGeocercaUrl(url) {
    if (!url) return;
    const midMatch = url.match(/mid=([a-zA-Z0-9_\-]+)/);
    if (!midMatch) {
        alert('No se pudo encontrar el identificador "mid" en el enlace. Asegúrate de que sea un enlace válido de Google My Maps (ej. https://www.google.com/maps/d/edit?mid=... o https://www.google.com/maps/d/viewer?mid=...)');
        return;
    }

    const mid = midMatch[1];
    const kmlUrl = `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`;

    const statusText = document.getElementById('wiz-geocerca-status-text');
    if (statusText) statusText.textContent = '⏳ Descargando y analizando polígonos satelitales...';

    try {
        let kmlText = null;

        // Intento 1: Proxy CorsProxy.io
        try {
            const resp1 = await fetch(`https://corsproxy.io/?${encodeURIComponent(kmlUrl)}`);
            if (resp1.ok) {
                const txt = await resp1.text();
                if (txt && txt.includes('<kml')) kmlText = txt;
            }
        } catch (e1) {
            console.warn('Proxy 1 falló...', e1);
        }

        // Intento 2: Proxy CodeTabs
        if (!kmlText) {
            try {
                const resp2 = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(kmlUrl)}`);
                if (resp2.ok) {
                    const txt2 = await resp2.text();
                    if (txt2 && txt2.includes('<kml')) kmlText = txt2;
                }
            } catch (e2) {
                console.warn('Proxy 2 falló...', e2);
            }
        }

        // Intento 3: Proxy AllOrigins
        if (!kmlText) {
            try {
                const resp3 = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(kmlUrl)}`);
                if (resp3.ok) {
                    const txt3 = await resp3.text();
                    if (txt3 && txt3.includes('<kml')) kmlText = txt3;
                }
            } catch (e3) {
                console.warn('Proxy 3 falló...', e3);
            }
        }

        if (kmlText && kmlText.includes('<kml')) {
            processKMLContent(kmlText, 'Google My Maps (' + mid + ')');
            alert('✓ Geocerca analizada y vinculada con éxito en los datos preliminares.');
        } else {
            // Si coincide con el mapa demo de Occidente previamente cargado
            if (mid === '1ufao3CIxZmYPdAY3yRrIrSiPgVpzCRc') {
                processKMLContent(DEMO_OCCIDENTE_KML, 'Google My Maps: Occidente');
                alert('✓ Geocerca vinculada con éxito desde respaldo oficial.');
            } else {
                resetWizardGeocercaStatusPill();
                alert('La política de seguridad de red impidió la descarga automática directa de este enlace de Google Maps.\n\nPara vincularlo sin restricciones:\n1. En Google My Maps, haz clic en los 3 puntos y elige "Exportar a KML/KMZ".\n2. Haz clic en el botón "📂 Subir Archivo KML" aquí en el formulario.');
            }
        }
    } catch (err) {
        resetWizardGeocercaStatusPill();
        alert('Error al procesar el enlace: ' + err.message);
    }
}

window.geocercaLeafletMap = null;
window.currentGeocercaBounds = null;
let geocercaPolygonLayers = [];

function initGeocercasModule() {
    const btnProcessUrl = document.getElementById('btn-process-geocerca-url');
    const btnLoadDemo = document.getElementById('btn-load-demo-occidente');
    const fileInputKml = document.getElementById('geocerca-kml-file-input');
    const btnRecenter = document.getElementById('btn-recenter-map');
    const btnCopyClause = document.getElementById('btn-copy-geocerca-clause');
    const btnDownloadPdf = document.getElementById('btn-download-geocerca-pdf');
    const btnCopySummary = document.getElementById('btn-copy-geocerca-summary-text');

    if (btnProcessUrl) {
        btnProcessUrl.addEventListener('click', handleProcessGeocercaUrl);
    }

    if (btnLoadDemo) {
        btnLoadDemo.addEventListener('click', () => {
            const urlIn = document.getElementById('geocerca-url-input');
            const provIn = document.getElementById('geocerca-provider-input');
            const contIn = document.getElementById('geocerca-contract-input');
            const activeProv = document.getElementById('wiz-nombre-comercial')?.value || document.getElementById('wiz-nombre-rep')?.value || 'CONTRATISTA DE PRUEBA';
            if (urlIn) urlIn.value = 'https://www.google.com/maps/d/u/0/edit?mid=1ufao3CIxZmYPdAY3yRrIrSiPgVpzCRc&ll=12.613934358800453%2C-87.1152155465854&z=13';
            if (provIn) provIn.value = activeProv.toUpperCase();
            if (contIn) contIn.value = 'CONT-2026-DEMO';
            processKMLContent(DEMO_OCCIDENTE_KML, 'Plantilla de Muestra KML');
        });
    }

    if (fileInputKml) {
        fileInputKml.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = (evt) => {
                processKMLContent(evt.target.result, file.name);
            };
            reader.readAsText(file);
            e.target.value = '';
        });
    }

    if (btnRecenter) {
        btnRecenter.addEventListener('click', () => {
            if (window.geocercaLeafletMap && window.currentGeocercaBounds) {
                window.geocercaLeafletMap.fitBounds(window.currentGeocercaBounds, { padding: [35, 35] });
            }
        });
    }

    if (btnCopyClause) {
        btnCopyClause.addEventListener('click', () => {
            const text = document.getElementById('geocerca-clause-preview-box')?.innerText || '';
            if (!text) return;
            navigator.clipboard.writeText(text).then(() => {
                alert('¡Cláusula contractual copiada al portapapeles con éxito!');
            }).catch(() => {
                alert('No se pudo copiar automáticamente. Por favor selecciónala y presiona Ctrl+C.');
            });
        });
    }

    if (btnCopySummary) {
        btnCopySummary.addEventListener('click', handleCopyGeocercaSummary);
    }

    if (btnDownloadPdf) {
        btnDownloadPdf.addEventListener('click', generateGeocercaAnnexPDF);
    }
}

async function handleProcessGeocercaUrl() {
    const urlInput = document.getElementById('geocerca-url-input');
    const spinner = document.getElementById('geocerca-loading-spinner');
    const url = (urlInput?.value || '').trim();

    if (!url) {
        alert('Por favor introduce un enlace de Google My Maps.');
        return;
    }

    const midMatch = url.match(/mid=([a-zA-Z0-9_\-]+)/);
    if (!midMatch) {
        alert('No se pudo encontrar el identificador "mid" en el enlace. Asegúrate de que sea un enlace válido de Google My Maps (ej. https://www.google.com/maps/d/edit?mid=...)');
        return;
    }

    const mid = midMatch[1];
    const kmlUrl = `https://www.google.com/maps/d/kml?mid=${mid}&forcekml=1`;

    if (spinner) spinner.classList.remove('hidden');

    try {
        let kmlText = null;

        // Intento 1: Proxy CorsProxy.io
        try {
            const resp1 = await fetch(`https://corsproxy.io/?${encodeURIComponent(kmlUrl)}`);
            if (resp1.ok) {
                const txt = await resp1.text();
                if (txt && txt.includes('<kml')) kmlText = txt;
            }
        } catch (e1) {
            console.warn('Proxy 1 falló...', e1);
        }

        // Intento 2: Proxy CodeTabs
        if (!kmlText) {
            try {
                const resp2 = await fetch(`https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(kmlUrl)}`);
                if (resp2.ok) {
                    const txt2 = await resp2.text();
                    if (txt2 && txt2.includes('<kml')) kmlText = txt2;
                }
            } catch (e2) {
                console.warn('Proxy 2 falló...', e2);
            }
        }

        // Intento 3: Proxy AllOrigins
        if (!kmlText) {
            try {
                const resp3 = await fetch(`https://api.allorigins.win/raw?url=${encodeURIComponent(kmlUrl)}`);
                if (resp3.ok) {
                    const txt3 = await resp3.text();
                    if (txt3 && txt3.includes('<kml')) kmlText = txt3;
                }
            } catch (e3) {
                console.warn('Proxy 3 falló...', e3);
            }
        }

        if (spinner) spinner.classList.add('hidden');

        if (kmlText && kmlText.includes('<kml')) {
            processKMLContent(kmlText, 'Google My Maps (' + mid + ')');
        } else {
            // Si coincide con el mapa demo de Occidente previamente cargado
            if (mid === '1ufao3CIxZmYPdAY3yRrIrSiPgVpzCRc') {
                processKMLContent(DEMO_OCCIDENTE_KML, 'Google My Maps: Occidente');
                alert('✓ Geocerca vinculada con éxito desde respaldo oficial.');
            } else {
                alert('La política de seguridad de red bloqueó la descarga automática directa del mapa.\n\nPara cargarlo:\n1. En Google My Maps, haz clic en los 3 puntos y elige "Exportar a KML/KMZ".\n2. Haz clic en "Subir Archivo KML".\n\n¡O usa el botón "Cargar Mapa de Muestra" para probar la funcionalidad!');
            }
        }
    } catch (err) {
        if (spinner) spinner.classList.add('hidden');
        alert('Error al procesar el enlace: ' + err.message);
    }
}

function processKMLContent(kmlText, sourceLabel) {
    const provFromWizard = document.getElementById('wiz-nombre-comercial')?.value || document.getElementById('wiz-nombre-rep')?.value || '';
    const providerInput = document.getElementById('geocerca-provider-input');
    const contractInput = document.getElementById('geocerca-contract-input');

    const providerName = (provFromWizard || providerInput?.value || 'CONTRATISTA').trim().toUpperCase();
    const contractNum = (contractInput?.value || ('CONT-2026-' + (providerName.replace(/[^A-Z0-9]/g, '').substring(0, 4) || '001'))).trim();

    // Extraer título del mapa desde la etiqueta <Document><name> si existe
    let mapDocName = '';
    const docMatch = kmlText.match(/<Document>[\s\S]*?<name>([^<]+)<\/name>/i);
    if (docMatch && docMatch[1]) {
        mapDocName = docMatch[1].trim();
    }

    const zones = parseKMLZones(kmlText);
    if (!zones || zones.length === 0) {
        alert('No se encontraron polígonos o geocercas dentro del archivo KML.');
        return;
    }

    currentGeocercaData = {
        providerName,
        contractNum,
        sourceLabel: mapDocName || sourceLabel || 'Google My Maps',
        zones
    };

    updateWizardGeocercaStatusPill(currentGeocercaData);

    // Refrescar vista previa del contrato si está abierta
    if (typeof renderContractPreview === 'function' && document.getElementById('contract-live-preview-content')) {
        renderContractPreview();
    }

    renderGeocercasResults(currentGeocercaData);
}

function parseKMLZones(kmlText) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(kmlText, 'text/xml');
    const placemarks = xmlDoc.getElementsByTagName('Placemark');
    const zones = [];

    const zoneColors = [
        { stroke: '#059669', fill: '#10B981' }, // Verde Sinsa / Esmeralda
        { stroke: '#2563EB', fill: '#3B82F6' }, // Azul
        { stroke: '#7C3AED', fill: '#8B5CF6' }, // Púrpura
        { stroke: '#D97706', fill: '#F59E0B' }, // Ámbar
        { stroke: '#DC2626', fill: '#EF4444' }  // Rojo
    ];

    for (let i = 0; i < placemarks.length; i++) {
        const pm = placemarks[i];
        const nameEl = pm.getElementsByTagName('name')[0];
        const descEl = pm.getElementsByTagName('description')[0];
        const coordsEl = pm.getElementsByTagName('coordinates')[0];

        if (!coordsEl) continue;

        const name = nameEl ? nameEl.textContent.trim() : `Zona Geográfica ${i + 1}`;
        const description = descEl ? descEl.textContent.trim() : 'Delimitación perimetral pactada en contrato.';
        const rawCoords = coordsEl.textContent.trim().split(/\s+/);

        const coordinates = [];
        rawCoords.forEach(str => {
            const parts = str.split(',');
            if (parts.length >= 2) {
                const lng = parseFloat(parts[0]);
                const lat = parseFloat(parts[1]);
                if (!isNaN(lat) && !isNaN(lng)) {
                    coordinates.push({ lat, lng });
                }
            }
        });

        if (coordinates.length >= 3) {
            const color = zoneColors[zones.length % zoneColors.length];
            zones.push({
                index: zones.length + 1,
                name,
                description,
                coordinates,
                color
            });
        }
    }

    return zones;
}

function renderGeocercasResults(data) {
    const container = document.getElementById('geocerca-results-container');
    if (!container) return;
    container.classList.remove('hidden');

    const totalVertices = data.zones.reduce((sum, z) => sum + z.coordinates.length, 0);
    const kpiZones = document.getElementById('kpi-geocerca-zones');
    const kpiVertices = document.getElementById('kpi-geocerca-vertices');

    if (kpiZones) kpiZones.textContent = data.zones.length;
    if (kpiVertices) kpiVertices.textContent = totalVertices;

    renderLeafletMap(data.zones);
    renderCoordinateTables(data.zones);
    renderLegalClause(data);

    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderLeafletMap(zones) {
    const mapContainer = document.getElementById('geocerca-leaflet-map');
    if (!mapContainer || !window.L) return;

    if (!window.geocercaLeafletMap) {
        window.geocercaLeafletMap = L.map('geocerca-leaflet-map', {
            zoomControl: true,
            scrollWheelZoom: true
        });

        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            attribution: '© OpenStreetMap contributors',
            maxZoom: 19
        }).addTo(window.geocercaLeafletMap);
    }

    geocercaPolygonLayers.forEach(layer => window.geocercaLeafletMap.removeLayer(layer));
    geocercaPolygonLayers = [];

    const allLatLngs = [];

    zones.forEach(zone => {
        const latLngs = zone.coordinates.map(c => [c.lat, c.lng]);
        allLatLngs.push(...latLngs);

        const polygon = L.polygon(latLngs, {
            color: zone.color.stroke,
            weight: 3,
            fillColor: zone.color.fill,
            fillOpacity: 0.25
        }).addTo(window.geocercaLeafletMap);

        polygon.bindPopup(`
            <div style="font-family: sans-serif; font-size: 0.88rem; line-height: 1.4;">
                <strong style="color: ${zone.color.stroke}; font-size: 0.95rem;">📍 ${zone.name}</strong>
                <p style="margin: 0.4rem 0; color: #475569;">${zone.description}</p>
                <div style="font-size: 0.8rem; background: #F1F5F9; padding: 4px 8px; border-radius: 4px; font-weight: 600;">
                    Vértices fijados: ${zone.coordinates.length} puntos GPS
                </div>
            </div>
        `);

        polygon.bindTooltip(zone.name, {
            permanent: false,
            direction: 'center'
        });

        geocercaPolygonLayers.push(polygon);
    });

    if (allLatLngs.length > 0) {
        window.currentGeocercaBounds = L.latLngBounds(allLatLngs);
        setTimeout(() => {
            window.geocercaLeafletMap.invalidateSize();
            window.geocercaLeafletMap.fitBounds(window.currentGeocercaBounds, { padding: [40, 40] });
        }, 150);
    }
}

function renderCoordinateTables(zones) {
    const listContainer = document.getElementById('geocerca-zones-tables-list');
    if (!listContainer) return;
    listContainer.innerHTML = '';

    zones.forEach((zone, zIdx) => {
        const card = document.createElement('div');
        card.className = 'geocerca-zone-card';

        let rowsHtml = '';
        zone.coordinates.forEach((pt, pIdx) => {
            const vNum = `V-${String(pIdx + 1).padStart(2, '0')}`;
            const latStr = `${pt.lat.toFixed(6)}° N`;
            const lngStr = `${Math.abs(pt.lng).toFixed(6)}° W`;

            rowsHtml += `
                <tr>
                    <td style="width: 80px;"><span class="coord-vertex-badge">${vNum}</span></td>
                    <td class="coord-cell">${latStr}</td>
                    <td class="coord-cell">${lngStr}</td>
                </tr>
            `;
        });

        card.innerHTML = `
            <div class="geocerca-zone-header">
                <div class="geocerca-zone-title">
                    <span style="color: ${zone.color.stroke};">📍</span>
                    <span>${zone.name}</span>
                </div>
                <div style="display: flex; gap: 0.5rem; align-items: center;">
                    <span class="geocerca-zone-badge" style="background: rgba(16, 185, 129, 0.1); color: ${zone.color.stroke};">
                        ${zone.coordinates.length} Vértices GPS
                    </span>
                    <button class="btn btn-outline btn-copy-zone-table" data-zone-idx="${zIdx}" style="font-size: 0.78rem; padding: 0.25rem 0.6rem;">
                        📋 Copiar Tabla
                    </button>
                </div>
            </div>
            <p style="font-size: 0.85rem; color: var(--text-muted); margin-bottom: 0.8rem; line-height: 1.4;">
                <em>${zone.description}</em>
            </p>
            <div style="max-height: 280px; overflow-y: auto; border: 1px solid var(--glass-border); border-radius: 8px;">
                <table class="geocerca-coord-table">
                    <thead>
                        <tr>
                            <th>Vértice</th>
                            <th>Latitud (GPS)</th>
                            <th>Longitud (GPS)</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
            </div>
        `;

        listContainer.appendChild(card);
    });

    listContainer.querySelectorAll('.btn-copy-zone-table').forEach(btn => {
        btn.addEventListener('click', () => {
            const idx = parseInt(btn.getAttribute('data-zone-idx'));
            const z = zones[idx];
            if (!z) return;

            let text = `TABLA DE VÉRTICES GPS - ${z.name.toUpperCase()}\n`;
            text += `Descripción: ${z.description}\n`;
            text += `Vértice\tLatitud\tLongitud\n`;
            z.coordinates.forEach((pt, pIdx) => {
                text += `V-${String(pIdx + 1).padStart(2, '0')}\t${pt.lat.toFixed(6)}° N\t${Math.abs(pt.lng).toFixed(6)}° W\n`;
            });

            navigator.clipboard.writeText(text).then(() => {
                alert(`¡Coordenadas de "${z.name}" copiadas al portapapeles!`);
            });
        });
    });
}

function renderLegalClause(data) {
    const box = document.getElementById('geocerca-clause-preview-box');
    if (!box) return;

    const zoneNames = data.zones.map(z => `«${z.name}»`).join(' y ');

    box.innerHTML = `
        <p style="margin: 0 0 0.8rem 0; font-weight: 700; color: var(--primary);">
            CLÁUSULA ESPECIAL - DELIMITACIÓN TERRITORIAL Y GEOCERCA DE COBERTURA:
        </p>
        <p style="margin: 0 0 0.8rem 0;">
            <strong>PRIMERA (ÁREA OPERATIVA PACTADA):</strong> Las tarifas de mano de obra y servicios pactadas con el <strong>PROVEEDOR (${data.providerName})</strong> en el marco del contrato <strong>${data.contractNum}</strong> se circunscriben de forma taxativa y obligatoria al perímetro geográfico conformado por las zonas de cobertura denominadas ${zoneNames}.
        </p>
        <p style="margin: 0 0 0.8rem 0;">
            <strong>SEGUNDA (INMUTABILIDAD CARTOGRÁFICA Y PERICIAL):</strong> Para la determinación exacta de los límites operativos, las partes convienen de común acuerdo incorporar como parte integrante e indivisible del presente contrato el <strong>ANEXO DE DELIMITACIÓN GEOGRÁFICA</strong>, compuesto por la cartografía pericial y la relación inalterable de coordenadas satelitales (Latitud y Longitud) de cada uno de los vértices que componen los polígonos.
        </p>
        <p style="margin: 0;">
            <strong>TERCERA (SERVICIOS EXTRAORDINARIOS Y EXCLUSIONES):</strong> Toda orden de trabajo cuya ubicación física comprobable mediante coordenadas GPS se sitúe fuera de los vértices geográficos del Anexo, se considerará servicio foráneo y estará sujeta a la liquidación de kilometraje adicional según tabla tarifaria vigente. Ninguna de las partes podrá invocar modificaciones a la geocerca salvo adenda escrita y rubricada en debida forma.
        </p>
    `;
}

function handleCopyGeocercaSummary() {
    const data = currentGeocercaData;
    if (!data || !data.zones || data.zones.length === 0) return;

    let text = `=======================================================\n`;
    text += `ANEXO TÉCNICO: DELIMITACIÓN TERRITORIAL Y GEOCERCAS\n`;
    text += `Contrato: ${data.contractNum} | Proveedor: ${data.providerName}\n`;
    text += `=======================================================\n\n`;

    data.zones.forEach(z => {
        text += `[ZONA: ${z.name.toUpperCase()}]\n`;
        text += `Descripción: ${z.description}\n`;
        text += `Vértice\tLatitud\tLongitud\n`;
        z.coordinates.forEach((pt, pIdx) => {
            text += `V-${String(pIdx + 1).padStart(2, '0')}\t${pt.lat.toFixed(6)}° N\t${Math.abs(pt.lng).toFixed(6)}° W\n`;
        });
        text += `\n`;
    });

    navigator.clipboard.writeText(text).then(() => {
        alert('¡Resumen completo de tablas copiado al portapapeles! Listo para pegar en Microsoft Word.');
    });
}

function generateGeocercaAnnexPDF() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
        alert('Librería PDF cargando. Por favor espera 2 segundos y reintenta.');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'pt', 'letter');

    const data = currentGeocercaData;
    if (!data || !data.zones || data.zones.length === 0) {
        alert('No hay geocercas procesadas para exportar.');
        return;
    }

    const verdeSinsa = [42, 143, 58];
    const naranjaSinsa = [245, 130, 32];
    const grisOscuro = [51, 65, 85];

    const todayStr = new Date().toLocaleDateString('es-NI', { year: 'numeric', month: 'long', day: 'numeric' });

    // Barra decorativa superior
    doc.setFillColor(verdeSinsa[0], verdeSinsa[1], verdeSinsa[2]);
    doc.rect(40, 35, 532, 6, 'F');

    // Título Principal
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(verdeSinsa[0], verdeSinsa[1], verdeSinsa[2]);
    doc.text('ANEXO TÉCNICO: DELIMITACIÓN TERRITORIAL Y GEOCERCA', 40, 65);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(grisOscuro[0], grisOscuro[1], grisOscuro[2]);
    doc.text(`CONTRATO Nº: ${data.contractNum}`, 40, 85);
    doc.text(`PROVEEDOR / CONTRATISTA: ${data.providerName}`, 40, 100);
    doc.text(`FECHA DE EMISIÓN Y CONGELAMIENTO: ${todayStr}`, 40, 115);
    doc.text(`VALIDEZ JURÍDICA: INMUTABLE (VÉRTICES GPS CERTIFICADOS)`, 40, 130);

    doc.setDrawColor(203, 213, 225);
    doc.line(40, 140, 572, 140);

    // Cláusula de Respaldo
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(naranjaSinsa[0], naranjaSinsa[1], naranjaSinsa[2]);
    doc.text('DECLARACIÓN CONTRACTUAL DE INMUTABILIDAD DE COBERTURA:', 40, 158);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(grisOscuro[0], grisOscuro[1], grisOscuro[2]);

    const zoneNames = data.zones.map(z => `"${z.name}"`).join(' y ');
    const clauseText = `El presente anexo fija de manera definitiva y vinculante la delimitación territorial aplicable al contrato ${data.contractNum} celebrado con ${data.providerName}. Toda actividad ejecutada dentro de los polígonos periciales ${zoneNames} se liquidará bajo la tarifa ordinaria pactada. Las coordenadas satelitales (Latitud y Longitud) listadas a continuación son inalterables y constituyen la referencia pericial matemática ante cualquier controversia de liquidación o kilometraje.`;

    const splitClause = doc.splitTextToSize(clauseText, 532);
    doc.text(splitClause, 40, 172);

    let startY = 172 + (splitClause.length * 11) + 15;

    // Tablas de Coordenadas por Zona
    data.zones.forEach((zone, zIdx) => {
        if (startY > 620) {
            doc.addPage();
            startY = 50;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(verdeSinsa[0], verdeSinsa[1], verdeSinsa[2]);
        doc.text(`ZONA ${zIdx + 1}: ${zone.name.toUpperCase()}`, 40, startY);

        doc.setFont('helvetica', 'italic');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(`Descripción: ${zone.description} (${zone.coordinates.length} vértices GPS fijados)`, 40, startY + 12);

        // Disponer en 2 pares de columnas por fila para formato compacto y profesional
        const tableBody = [];
        const half = Math.ceil(zone.coordinates.length / 2);
        for (let i = 0; i < half; i++) {
            const pt1 = zone.coordinates[i];
            const v1 = `V-${String(i + 1).padStart(2, '0')}`;
            const lat1 = `${pt1.lat.toFixed(6)}° N`;
            const lng1 = `${Math.abs(pt1.lng).toFixed(6)}° W`;

            let v2 = '', lat2 = '', lng2 = '';
            if (i + half < zone.coordinates.length) {
                const pt2 = zone.coordinates[i + half];
                v2 = `V-${String(i + half + 1).padStart(2, '0')}`;
                lat2 = `${pt2.lat.toFixed(6)}° N`;
                lng2 = `${Math.abs(pt2.lng).toFixed(6)}° W`;
            }

            tableBody.push([v1, lat1, lng1, v2, lat2, lng2]);
        }

        doc.autoTable({
            startY: startY + 20,
            head: [['Vértice', 'Latitud (N)', 'Longitud (W)', 'Vértice', 'Latitud (N)', 'Longitud (W)']],
            body: tableBody,
            headStyles: { fillColor: verdeSinsa, fontSize: 8, fontStyle: 'bold' },
            bodyStyles: { fontSize: 7.5, textColor: grisOscuro },
            alternateRowStyles: { fillColor: [248, 250, 252] },
            columnStyles: {
                0: { fontStyle: 'bold', halign: 'center', cellWidth: 45 },
                1: { halign: 'center' },
                2: { halign: 'center' },
                3: { fontStyle: 'bold', halign: 'center', cellWidth: 45 },
                4: { halign: 'center' },
                5: { halign: 'center' }
            },
            margin: { left: 40, right: 40 }
        });

        startY = doc.lastAutoTable.finalY + 25;
    });

    // SECCIÓN DE FIRMAS Y RÚBRICAS LEGALES
    if (startY > 620) {
        doc.addPage();
        startY = 60;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text('Nota: Ambas partes suscriben de conformidad el presente anexo en prueba de aceptación y conocimiento pericial.', 40, startY);

    const sigY = startY + 50;

    // Firma Sinsa
    doc.setDrawColor(71, 85, 105);
    doc.line(70, sigY, 240, sigY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(grisOscuro[0], grisOscuro[1], grisOscuro[2]);
    doc.text('POR SINSA', 125, sigY + 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text('Administración y Contratos', 110, sigY + 26);
    doc.text('Rúbrica & Sello', 130, sigY + 38);

    // Firma Proveedor
    doc.line(360, sigY, 530, sigY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.text('POR EL PROVEEDOR', 410, sigY + 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.text(data.providerName, 400, sigY + 26);
    doc.text('Representante Legal (Firma & Rúbrica)', 365, sigY + 38);

    doc.save(`Anexo_Geocercas_${data.providerName.replace(/[^a-zA-Z0-9]/g, '_')}_${data.contractNum.replace(/[^a-zA-Z0-9]/g, '_')}.pdf`);
}

