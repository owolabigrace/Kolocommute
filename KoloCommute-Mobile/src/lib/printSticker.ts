import { Platform } from 'react-native';
import * as Print from 'expo-print';

/** Prints (or saves as PDF) the door sticker. `qrPng` is a base64 PNG of the QR code, without the data: prefix. */
export async function printSticker(args: { qrPng: string; routeName: string; fareLabel: string }): Promise<void> {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const html = `<html><head><meta name="viewport" content="width=device-width"><style>
    @page { margin: 12mm; }
    body { font-family: Arial, Helvetica, sans-serif; margin: 0; }
    .s { border: 10px solid #000; background: #FFB800; text-align: center; padding: 18px; }
    .b { background: #000; color: #FFB800; font-size: 34px; font-weight: 900; padding: 12px; letter-spacing: 1px; }
    .q { background: #fff; display: inline-block; padding: 14px; margin: 18px 0 10px; }
    .q img { width: 420px; height: 420px; display: block; }
    .r { font-size: 32px; font-weight: 800; margin: 6px 0; }
    .f { font-size: 26px; font-weight: 700; }
    .n { font-size: 16px; margin-top: 12px; }
  </style></head><body><div class="s">
    <div class="b">PAY THE DRIVER</div>
    <div class="q"><img src="data:image/png;base64,${args.qrPng}" /></div>
    <div class="r">${esc(args.routeName)}</div>
    <div class="f">${esc(args.fareLabel)}</div>
    <div class="n">Open KoloCommute, tap Pay and scan this code.</div>
  </div></body></html>`;
  if (Platform.OS === 'web') {
    // On web expo-print prints the current page; open a clean window instead.
    const w = window.open('', '_blank');
    if (!w) throw new Error('Allow pop-ups to print the sticker.');
    w.document.write(html);
    w.document.close();
    w.focus();
    w.print();
    return;
  }
  await Print.printAsync({ html });
}
