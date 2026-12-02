import { describe, expect, it } from 'vitest';
import {
  computeEffectiveLoadScore,
  computeProgressionDeltaPct,
  computeSessionVolumeKg,
  computeSetVolumeKg,
  computeTotalWeightKg,
  createDefaultSetTags,
  estimateOneRepMax,
  isReadyToProgress,
} from '../calculations';

describe('calculations domain engine', () => {
  it('calculates 45-degree leg press total load with 67 kg base sled', () => {
    expect(computeTotalWeightKg(65, 'plate_per_side', 67)).toBe(197);
    expect(computeTotalWeightKg(40, 'plate_per_side', 67)).toBe(147);
    expect(computeTotalWeightKg(25, 'per_side_only')).toBe(50);
    expect(computeTotalWeightKg(50, 'standard')).toBe(50);
  });

  it('assigns RIR1 primer + Fail for 3 sets, and all Fail for 2 sets', () => {
    expect(createDefaultSetTags(3)).toEqual(['rir1', 'fail', 'fail']);
    expect(createDefaultSetTags(2)).toEqual(['fail', 'fail']);
  });

  it('flags Ready to Progress only when all working sets hit targetRepMax cleanly (including unilateral L/R and ignoring warmup/dropset)', () => {
    expect(
      isReadyToProgress({
        isUnilateral: false,
        targetRepMax: 8,
        sets: [
          { id: '1', setNumber: 1, tag: 'warmup', weightKg: 30, reps: 4, completed: true },
          { id: '2', setNumber: 2, tag: 'rir1', weightKg: 50, reps: 8, completed: true },
          { id: '3', setNumber: 3, tag: 'fail', weightKg: 50, reps: 8, completed: true },
          { id: '4', setNumber: 4, tag: 'fail', weightKg: 50, reps: 8, completed: true },
          { id: '5', setNumber: 5, tag: 'dropset', weightKg: 35, reps: 5, completed: true },
        ],
      })
    ).toBe(true);

    // Review Focus #1: Unilateral imbalance (8L / 7R) must NOT be ready to progress
    expect(
      isReadyToProgress({
        isUnilateral: true,
        targetRepMax: 8,
        sets: [
          { id: '1', setNumber: 1, tag: 'rir1', weightKg: 10, repsLeft: 8, repsRight: 8, completed: true },
          { id: '2', setNumber: 2, tag: 'fail', weightKg: 10, repsLeft: 8, repsRight: 7, completed: true },
        ],
      })
    ).toBe(false);

    // Review Focus #2: Zero working sets (only warmup) returns false
    expect(
      isReadyToProgress({
        isUnilateral: false,
        targetRepMax: 8,
        sets: [{ id: '1', setNumber: 1, tag: 'warmup', weightKg: 20, reps: 10, completed: true }],
      })
    ).toBe(false);
  });

  it('ranks lower assistance offset as stronger for assisted_bw and increases estimated 1RM when reps increase (Review Focus #3 & Final Fix #1)', () => {
    expect(computeEffectiveLoadScore(15, 'assisted_bw')).toBeGreaterThan(
      computeEffectiveLoadScore(20.4, 'assisted_bw')
    );
    expect(estimateOneRepMax(60, 8, 'standard')).toBeCloseTo(76, 1);
    expect(estimateOneRepMax(20, 6, 'assisted_bw')).toBeCloseTo(-16.7, 1);
    expect(estimateOneRepMax(20, 1, 'assisted_bw')).toBe(-20);
    expect(estimateOneRepMax(20, 8, 'assisted_bw')).toBeGreaterThan(
      estimateOneRepMax(20, 6, 'assisted_bw')
    );
  });

  it('computes assisted_bw volume and 1RM accurately with and without user bodyweight', () => {
    // Without bodyweight, assistance offset must never inflate working volume
    expect(computeSetVolumeKg(25, 8, 'assisted_bw')).toBe(0);
    // With bodyweight (75 kg BW - 20 kg assist = 55 kg lifted * 8 reps = 440 kg)
    expect(computeSetVolumeKg(20, 8, 'assisted_bw', 0, 75)).toBe(440);
    // More assistance = less working volume (75 - 30 = 45 * 8 = 360)
    expect(computeSetVolumeKg(30, 8, 'assisted_bw', 0, 75)).toBe(360);
    // With bodyweight, estimated 1RM is positive: 55 * (1 + 8/30) = 69.7
    expect(estimateOneRepMax(20, 8, 'assisted_bw', 0, 75)).toBeCloseTo(69.7, 1);
    expect(estimateOneRepMax(20, 1, 'assisted_bw', 0, 75)).toBe(55);

    // Standard, plate_per_side, and per_side_only working volumes
    expect(computeSetVolumeKg(65, 8, 'plate_per_side', 67)).toBe(1576);
    expect(computeSetVolumeKg(25, 12, 'per_side_only')).toBe(600);
    expect(
      computeSessionVolumeKg(
        {
          id: 's1',
          templateId: 'upper',
          title: 'Upper',
          startedAt: '2026-11-10T09:00:00.000Z',
          status: 'completed',
          blocks: [
            {
              id: 'b1',
              exerciseId: 'assisted-pull-up-machine',
              exerciseName: 'Assisted Pull-Up Machine',
              loadMode: 'assisted_bw',
              isUnilateral: false,
              targetRepMax: 8,
              restSeconds: 120,
              sets: [
                { id: 'st1', setNumber: 1, tag: 'warmup', weightKg: 35, reps: 8, completed: true },
                { id: 'st2', setNumber: 2, tag: 'fail', weightKg: 20, reps: 8, completed: true },
                { id: 'st3', setNumber: 3, tag: 'fail', weightKg: 20, reps: 8, completed: false },
              ],
            },
          ],
        },
        75
      )
    ).toBe(440);
  });

  it('computes positive progression delta when assisted_bw offset decreases', () => {
    // Standard: 40 -> 50 is +25%
    expect(computeProgressionDeltaPct(40, 50, 'standard')).toBe(25);
    // Assisted BW: 27.2 kg assist -> 20.4 kg assist is +25% stronger (lower assist = stronger)
    expect(computeProgressionDeltaPct(27.2, 20.4, 'assisted_bw')).toBe(25);
    // Assisted BW regression: 20 -> 25 kg assist is -25%
    expect(computeProgressionDeltaPct(20, 25, 'assisted_bw')).toBe(-25);
  });
});
