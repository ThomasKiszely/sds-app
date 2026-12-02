import { describe, it, expect } from 'vitest';
const { initials } = require('../src/utils/viewHelpers');

describe('initials', () => {
    it('tager første og sidste navn', () => {
        expect(initials('Anna Holm')).toBe('AH');
        expect(initials('Aleksandra Wiśniewska-Kowalczyk')).toBe('AW');
    });

    it('springer navneendelser som III og Jr. over', () => {
        expect(initials('Christopher Alexander Montgomery III')).toBe('CM');
        expect(initials('Martin Luther King Jr.')).toBe('MK');
    });

    it('klarer korte navne, accenter og emoji', () => {
        expect(initials('Jo')).toBe('J');
        expect(initials('Đặng Thị Ngọc Hân')).toBe('ĐH');
        expect(initials('🦊 Fox')).toBe('🦊F');
        expect(initials('  Sam   Lee ')).toBe('SL');
        expect(initials('')).toBe('?');
    });
});
