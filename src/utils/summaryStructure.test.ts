import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFormulaCandidates } from './summaryStructure';

test('extractFormulaCandidates supports Unicode subscripts, superscripts, and math operators', () => {
  const text = [
    'Titration dilution uses C₁V₁/n₁ = C₂V₂/n₂ for stoichiometric equivalence.',
    'Mass-energy equivalence is E = mc² and Pythagorean relation is a² + b² = c².',
    'Force obeys F = m × a, speed is v = d ÷ t, and free energy obeys ΔG = ΔH − T · ΔS.',
    'Water auto-ionization constant is Kw = 1.0 × 10⁻¹⁴ at 298 K.',
  ].join('\n');

  const extracted = extractFormulaCandidates(text);

  assert.ok(extracted.includes('C₁V₁/n₁ = C₂V₂/n₂'));
  assert.ok(extracted.includes('E = mc²'));
  assert.ok(extracted.includes('a² + b² = c²'));
  assert.ok(extracted.includes('F = m × a'));
  assert.ok(extracted.includes('v = d ÷ t'));
  assert.ok(extracted.includes('ΔG = ΔH − T · ΔS'));
  assert.ok(extracted.includes('Kw = 1.0 × 10⁻¹⁴'));
});

test('extractFormulaCandidates extracts compact symbolic equations like PV = nRT and ASCII equivalents', () => {
  const text = [
    'The ideal gas law states PV = nRT under standard conditions.',
    'Ohm law states V = IR across a resistor.',
    'Titration dilution in ASCII notation is C1V1/n1 = C2V2/n2 for calculations.',
  ].join('\n');

  const extracted = extractFormulaCandidates(text);

  assert.ok(extracted.includes('PV = nRT'));
  assert.ok(extracted.includes('V = IR'));
  assert.ok(extracted.includes('C1V1/n1 = C2V2/n2'));
});

test('extractFormulaCandidates stops cleanly before trailing explanatory English prose and unmatched delimiters', () => {
  const text = [
    'The dilution equation (C₁V₁/n₁ = C₂V₂/n₂) explains how molarity scales with volume.',
    'Reaction rate follows v0 = Vmax * [S] / (Km + [S]) where Km is the Michaelis constant.',
    'Entropy change obeys ΔS = q_rev / T, which holds for reversible isothermal steps.',
  ].join('\n');

  const extracted = extractFormulaCandidates(text);

  assert.deepEqual(extracted, [
    'C₁V₁/n₁ = C₂V₂/n₂',
    'v0 = Vmax * [S] / (Km + [S])',
    'ΔS = q_rev / T',
  ]);
});

test('extractFormulaCandidates ignores ordinary prose assignments and deduplicates repeated formulas', () => {
  const text = [
    'Total = 100 students completed the titration lab.',
    'The final answer = correct for every balanced equation.',
    'Chapter = 2 introduces ideal gases.',
    'First mention: PV = nRT.',
    'Second mention without spaces: PV=nRT.',
    'Third mention: C₁V₁/n₁ = C₂V₂/n₂ and again C₁V₁/n₁ = C₂V₂/n₂.',
  ].join('\n');

  const extracted = extractFormulaCandidates(text);

  assert.deepEqual(extracted, ['PV = nRT', 'C₁V₁/n₁ = C₂V₂/n₂']);
});
