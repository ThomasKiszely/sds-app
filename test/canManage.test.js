import { describe, it, expect } from 'vitest';

const { canManage } = require('../src/services/userService');
const { userRoles } = require('../src/utils/userRoles');

describe('canManage - sælger/planlægger', () => {
    it.each([
        // [aktør, målrolle, forventet]

        // En planner må oprette den nye rolle
        [userRoles.planner, userRoles.sellerPlanner, true],

        // En sellerPlanner må det samme som en planner
        [userRoles.sellerPlanner, userRoles.seller, true],
        [userRoles.sellerPlanner, userRoles.planner, true],
        [userRoles.sellerPlanner, userRoles.cleaner, true],
        [userRoles.sellerPlanner, userRoles.sellerPlanner, true],

        // Men aldrig oprette en admin
        [userRoles.sellerPlanner, userRoles.admin, false],

        // En almindelig sælger må stadig ikke oprette brugere
        [userRoles.seller, userRoles.sellerPlanner, false],
    ])('%s må oprette %s: %s', (actor, target, expected) => {
        expect(canManage(actor, target)).toBe(expected);
    });
});