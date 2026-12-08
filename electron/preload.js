// Ponte segura entre a pagina (painel) e o processo principal.
// Usada para abrir o WhatsApp Desktop direto, sem passar pelo navegador.
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("rincao", {
  // phone: so digitos (ex.: 5555999999999) / text: mensagem opcional
  openWhatsApp: (phone, text) => ipcRenderer.invoke("open-whatsapp", { phone, text }),
  whatsappDesktop: () => ipcRenderer.invoke("whatsapp-desktop"),
  // estado da impressora: offline, sem papel, trabalho travado na fila
  printerStatus: (name) => ipcRenderer.invoke("printer-status", { name }),
  // aviso do processo principal quando uma impressao nao saiu (offline etc.)
  // devolve a funcao para cancelar a assinatura
  onPrintFalhou: (callback) => {
    const handler = (_e, dados) => { try { callback(dados); } catch (e) {} };
    ipcRenderer.on("print-falhou", handler);
    return () => ipcRenderer.removeListener("print-falhou", handler);
  },
});
