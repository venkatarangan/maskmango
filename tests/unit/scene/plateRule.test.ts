import { describe, expect, it } from 'vitest';
import { detect } from '../../../src/core/detect';
import { readRegistration } from '../../../src/core/detect/rules/vehiclePlate';
import { layout, textOf } from '../helpers';

const plates = (...lines: string[]) => {
  const words = layout(lines);
  const { findings } = detect(words, { region: 'IN', enabled: {} });
  return findings.filter((f) => f.category === 'vehicle_plate').map((f) => textOf(words, f.wordIds));
};

describe('reading a registration number', () => {
  it('accepts the usual shapes with or without separators', () => {
    expect(readRegistration('MH12AB1234')).toEqual({ text: 'MH12AB1234', fixes: 0 });
    expect(readRegistration('MH 12 AB 1234')?.text).toBe('MH12AB1234');
    expect(readRegistration('KA-05-MN-4321')?.text).toBe('KA05MN4321');
    expect(readRegistration('DL1C4567')?.text).toBe('DL1C4567'); // one-digit district, one series letter
    expect(readRegistration('TN63BL2058')?.text).toBe('TN63BL2058');
    expect(readRegistration('UP80 1234')?.text).toBe('UP801234'); // no series letters
    expect(readRegistration('MH12ABC1234')?.text).toBe('MH12ABC1234'); // three series letters
  });
  it('corrects OCR look-alikes by position and says how many', () => {
    expect(readRegistration('MH12AB123O')).toEqual({ text: 'MH12AB1230', fixes: 1 });
    expect(readRegistration('MHI2A81234')).toEqual({ text: 'MH12AB1234', fixes: 2 });
  });
  it('rejects unknown state codes, impossible numbers and the wrong shape', () => {
    expect(readRegistration('ZZ12AB1234')).toBeNull();
    expect(readRegistration('MH00AB1234')).toBeNull();
    expect(readRegistration('MH12AB0000')).toBeNull();
    expect(readRegistration('MH12AB12')).toBeNull();
    expect(readRegistration('12345678')).toBeNull();
    expect(readRegistration('ABCDEFGH')).toBeNull();
  });
});

describe('the vehicle_plate rule', () => {
  it('finds a registration in running text, spaced or compact', () => {
    expect(plates('Parked MH 12 AB 1234 outside')).toEqual(['MH 12 AB 1234']);
    expect(plates('KA05MN4321')).toEqual(['KA05MN4321']);
  });
  it('finds the Bharat series', () => {
    expect(plates('Plate 22 BH 1234 AA')).toEqual(['22 BH 1234 AA']);
    expect(plates('22BH1234A')).toEqual(['22BH1234A']);
  });
  it('does not fire on look-alike strings that are not registrations', () => {
    expect(plates('Invoice INV2024 0001')).toEqual([]);
    expect(plates('Call 9876543210 now')).toEqual([]);
    expect(plates('Order ZZ12AB1234')).toEqual([]);
  });
  it('can be switched off', () => {
    const words = layout(['MH12AB1234']);
    expect(detect(words, { region: 'IN', enabled: { vehicle_plate: false } }).findings.filter((f) => f.category === 'vehicle_plate')).toEqual([]);
  });
  it('is more confident when a label says it is a vehicle number', () => {
    const conf = (line: string) => {
      const words = layout([line]);
      return detect(words, { region: 'IN', enabled: {} }).findings.find((f) => f.category === 'vehicle_plate')?.confidence ?? 0;
    };
    expect(conf('Vehicle No: MH12AB1234')).toBeGreaterThan(conf('MH12AB1234'));
    expect(conf('MH12AB123O')).toBeLessThan(conf('MH12AB1234'));
  });
});
