import assert from 'node:assert/strict'
import { test } from 'node:test'
import { languageOf, sentences } from '../server/supertonic.ts'

test('the language is found by the letters', () => {
  assert.equal(languageOf('Привет, как дела?'), 'ru')
  assert.equal(languageOf('Привіт, як справи?'), 'uk')
  assert.equal(languageOf('Hello there'), 'en')
})

test('short sentences are read together, long ones apart', () => {
  assert.deepEqual(sentences('Раз. Два! Три?'), ['Раз. Два! Три?'])
  assert.deepEqual(sentences('Раз. Два. Три.', 9), ['Раз. Два.', 'Три.'])
  assert.deepEqual(sentences('Первая строка\n\nВторая строка'), ['Первая строка', 'Вторая строка'])
  assert.deepEqual(sentences('   '), [])
})
