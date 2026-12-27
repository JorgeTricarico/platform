import { describe, it, expect } from 'vitest';
import { buildZencoReadyMsg } from '../lib/whatsapp-zenco-template.js';

const BAG_NOTICE = 'Recordá traer tu bolsa para retirar.';
const PRICE_90_NOTICE =
  'Pasados los 90 días sin retirar, si hubo actualización de precios se cobrará con el valor vigente.';

describe('buildZencoReadyMsg', () => {
  it('mode=long incluye intro, prenda, dirección, horarios, bolsa y aviso 90 días', () => {
    const msg = buildZencoReadyMsg(['campera negra'], { mode: 'long' });
    expect(msg).toContain('Te escribimos de *Zenko*');
    expect(msg).toContain('Ya está listo tu *«campera negra»*');
    expect(msg).toContain('Independencia 243, Morón');
    expect(msg).toContain('Lun-Vie');
    expect(msg).toContain('Sáb');
    expect(msg).toContain(BAG_NOTICE);
    expect(msg).toContain(PRICE_90_NOTICE);
    expect(msg).toContain('¡Te esperamos!');
  });

  it('mode=short omite intro/cierre pero mantiene bolsa y aviso 90 días', () => {
    const msg = buildZencoReadyMsg(['saco azul'], { mode: 'short' });
    expect(msg).not.toContain('Te escribimos de *Zenko*');
    expect(msg).not.toContain('¡Te esperamos!');
    expect(msg).toContain('*«saco azul»*');
    expect(msg).toContain('Independencia 243, Morón');
    expect(msg).toContain(BAG_NOTICE);
    expect(msg).toContain(PRICE_90_NOTICE);
  });

  it('soporta múltiples prendas', () => {
    const msg = buildZencoReadyMsg(['campera', 'pantalón'], { mode: 'long' });
    expect(msg).toContain('Ya están listos: *«campera»*, *«pantalón»*');
  });

  it('soporta lista vacía de prendas', () => {
    const msg = buildZencoReadyMsg([], { mode: 'long' });
    expect(msg).toContain('Tu pedido ya está listo');
    expect(msg).toContain(BAG_NOTICE);
    expect(msg).toContain(PRICE_90_NOTICE);
  });
});
