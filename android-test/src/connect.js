// Fresh APK build trigger after updating the official launcher artwork.
// Build refresh: official VOLT WORX launcher artwork is generated in the Android workflow.
import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

(() => {
  let nativeDeviceId = null;
  let webDevice = null;
  let scanTimer = null;
  let scanning = false;
  let initPromise = null;
  const seen = new Map();

  const appFrame = document.getElementById('app');
  let appDocument = document;
  const bindAppFrame = () => {
    try {
      const child = appFrame?.contentWindow;
      const childDoc = child?.document;
      if (!childDoc) return false;
      appDocument = childDoc;
      child.vwConnectScan = (...args) => window.vwConnectScan(...args);
      child.vwConnectDisconnect = (...args) => window.vwConnectDisconnect(...args);
      return true;
    } catch (_) { return false; }
  };
  const el = (id) => {
    bindAppFrame();
    return appDocument.getElementById(id) || document.getElementById(id);
  };
  const setStatus = (message, color = '#f0d18a') => {
    const node = el('connectStatus');
    if (node) { node.textContent = message; node.style.color = color; }
  };
  const setHint = (message) => { const node = el('connectHint'); if (node) node.textContent = message; };
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const setConnected = (yes) => {
    const button = el('connectDisconnectButton');
    if (button) { button.disabled = !yes; button.style.opacity = yes ? '1' : '.55'; button.style.cursor = yes ? 'pointer' : 'not--allowed'; }
  };
  const renderDevices = () => {
    const root = el('connectDeviceList');
    if (!root) return;
    if (!seen.size) { root.innerHTML = ''; return; }
    root.innerHTML = [...seen.values()].map(d => {
      const id = escapeHtml(d.deviceId);
      const name = escapeHtml(d.name || 'Unbekanntes BLE-Gerät');
      return '<button type="button" class="card" style="text-align:left;width:100%;cursor:pointer" data-ble-id="'+id+'"><b>'+name+'</b><small style="display:block;color:var(--muted);margin-top:5px">Geräte-ID: '+id+'</small></button>';
    }).join('');
    root.querySelectorAll('[data-ble-id]').forEach(button => button.addEventListener('click', () => connectNative(button.getAttribute('data-ble-id'))));
  };
  const renderServices = (services) => {
    const root = el('connectDeviceInfo');
    if (!root) return;
    if (!services.length) {
      root.innerHTML = '<div class="card"><b>Verbunden – keine GATT-Dienste gemeldet</b><p style="font-size:12px;color:var(--muted)">Das Gerät hat bei der Abfrage keine Dienste bereitgestellt.</p></div>';
      return;
    }
    root.innerHTML = '<div class="card"><h2>Erkannte Bluetooth-Dienste</h2><p style="font-size:12px;color:var(--muted)">Nur Strukturinformationen. Noch keine Messwerte und keine Schreibzugriffe.</p>'+
      services.map(service => '<div style="padding:10px 0;border-top:1px solid var(--line)"><b style="font-size:12px;overflow-wrap:anywhere">'+escapeHtml(service.uuid)+'</b>'+
        (service.characteristics || []).map(ch => {
          const props = Object.entries(ch.properties || {}).filter(([,v]) => v).map(([k]) => k).join(' · ') || 'keine Eigenschaften gemeldet';
          return '<div style="margin:8px 0 0 10px;font-size:11px;color:var(--muted);overflow-wrap:anywhere">↳ '+escapeHtml(ch.uuid)+'<br>'+escapeHtml(props)+'</div>';
        }).join('')+'</div>').join('')+'</div>';
  };
  const isNativeAndroid = () => {
    try { return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android'; }
    catch (_) { return false; }
  };
  const initialize = async () => {
    if (!isNativeAndroid()) return false;
    if (!initPromise) {
      initPromise = BleClient.initialize().catch(error => {
        initPromise = null;
        throw new Error('Android-Bluetoothmodul konnte nicht initialisiert werden: ' + (error?.message || error));
      });
    }
    await initPromise;
    const subtitle = el('connectSubtitle');
    if (subtitle) subtitle.textContent = 'Android-Bluetoothschnittstelle bereit';
    return true;
  };
  async function connectNative(deviceId) {
    try {
      if (scanning) { await BleClient.stopLEScan(); scanning = false; clearTimeout(scanTimer); if (el('connectScanButton')) el('connectScanButton').disabled = false; }
      setStatus('Verbinde mit Gerät …');
      await BleClient.connect({ deviceId, timeout: 15000 });
      nativeDeviceId = deviceId;
      setConnected(true);
      setStatus('Verbunden – Dienste werden gelesen', '#7fe0a2');
      const result = await BleClient.getServices({ deviceId });
      renderServices(result?.services || []);
      setHint('Verbindung steht. Es wurden ausschließlich BLE-Dienste und Eigenschaften abgefragt.');
    } catch (error) {
      setStatus('Verbindung fehlgeschlagen', '#ff9b9b');
      setHint(error?.message || String(error));
    }
  }
  let scanRequestActive = false;
  window.vwConnectScan = async () => {
    if (scanRequestActive) return;
    scanRequestActive = true;
    const scanButton = el('connectScanButton');
    if (scanButton) { scanButton.disabled = true; scanButton.textContent = 'Bluetooth wird geöffnet …'; }
    seen.clear();
    renderDevices();
    const info = el('connectDeviceInfo');
    if (info) info.innerHTML = '';
    try {
      setStatus('Bluetooth wird vorbereitet …');
      if (isNativeAndroid()) {
        await initialize();
        const enabled = await BleClient.isEnabled();
        if (!enabled?.value) await BleClient.requestEnable();
        setStatus('Android-Geräteauswahl wird geöffnet …');
        // Use the plugin's native picker instead of repeatedly starting/stopping
        // requestLEScan; this avoids the known second-scan issue on Android.
        const device = await BleClient.requestDevice({
          optionalServices: [
            '00001800-0000-1000-8000-00805f9b34fb',
            '0000180a-0000-1000-8000-00805f9b34fb',
            '0000180f-0000-1000-8000-00805f9b34fb',
            '6e400001-0000-0000-006e-696e65626f74',
            '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
          ]
        });
        if (!device?.deviceId) throw new Error('Android hat kein Bluetooth-Gerät zurückgegeben.');
        seen.set(device.deviceId, {deviceId:device.deviceId,name:device.name || 'Bluetooth-Gerät'});
        renderDevices();
        await connectNative(device.deviceId);
      } else if (navigator.bluetooth?.requestDevice) {
        setStatus('Bluetooth-Gerät im Bluefy-Auswahldialog wählen …');
        webDevice = await navigator.bluetooth.requestDevice({
          acceptAllDevices:true,
          optionalServices:[
            'generic_access','device_information','battery_service',
            '6e400001-0000-0000-006e-696e65626f74',
            '6e400001-b5a3-f393-e0a9-e50e24dcca9e'
          ]
        });
        setStatus('Verbinde mit '+(webDevice.name || 'Bluetooth-Gerät')+' …');
        const server = await webDevice.gatt.connect();
        const services = await server.getPrimaryServices();
        nativeDeviceId = null;
        setConnected(true);
        webDevice.addEventListener('gattserverdisconnected', () => {
          setConnected(false); setStatus('Bluetooth-Verbindung getrennt');
        });
        const expanded = [];
        for (const service of services) {
          const characteristics = await service.getCharacteristics();
          expanded.push({uuid:service.uuid,characteristics:characteristics.map(ch => ({uuid:ch.uuid,properties:ch.properties}))});
        }
        renderServices(expanded);
        setStatus('Verbunden – Dienste erkannt', '#7fe0a2');
        setHint('Bluefy hat eine BLE-Verbindung hergestellt. Es wurden nur Dienst- und Eigenschaftslisten gelesen.');
      } else {
        throw new Error('Dieser Browser bietet keine Web-Bluetooth-Schnittstelle. Bitte Bluefy verwenden oder die Android-App öffnen.');
      }
    } catch (error) {
      setStatus('Bluetooth konnte nicht gestartet werden', '#ff9b9b');
      setHint((error?.message || String(error)) + (isNativeAndroid() ? ' · Android-App erkannt' : ' · Keine native Android-Bluetoothschnittstelle erkannt'));
    } finally {
      scanRequestActive = false;
      if (scanButton) { scanButton.disabled = false; scanButton.textContent = 'Bluetooth-Geräte suchen'; }
    }
  };
  window.vwConnectDisconnect = async () => {
    try {
      if (nativeDeviceId) { await BleClient.disconnect({ deviceId: nativeDeviceId }); nativeDeviceId = null; }
      if (webDevice?.gatt?.connected) webDevice.gatt.disconnect();
      webDevice = null; setConnected(false);
      if (el('connectDeviceInfo')) el('connectDeviceInfo').innerHTML = '';
      setStatus('Verbindung getrennt');
      setHint('Es besteht keine aktive Bluetooth-Verbindung.');
    } catch (error) {
      setStatus('Trennen fehlgeschlagen', '#ff9b9b');
      setHint(error?.message || String(error));
    }
  };
  if (appFrame) {
    appFrame.addEventListener('load', () => {
      bindAppFrame();
      setTimeout(bindAppFrame, 250);
      setTimeout(bindAppFrame, 1000);
    });
    bindAppFrame();
    setTimeout(bindAppFrame, 250);
    setTimeout(bindAppFrame, 1000);
  }
})();

// Rebuild after correcting the HTML script placement in the Android test branch.

// Trigger syntax-validation build.

// Trigger rebuilt APK after invoice script syntax fix.

// Rebuild includes the v1.1 startup compatibility guard in app-v30-test.html.

// Rebuild trigger: adaptive launcher XML now points to the supplied VOLT WORX artwork.
