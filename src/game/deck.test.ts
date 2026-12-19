import { describe, expect, it } from 'vitest';
import itDeck from '../data/cards.json';
import halloweenDeck from '../data/cardsHalloween.json';
import christmasDeck from '../data/cardsChristmas.json';
import { Deck, DECK_CATEGORIES, MAX_PLAYERS, PERK_CATEGORY, validateDeck } from './deck';

const decks = { it: itDeck as Deck, halloween: halloweenDeck as Deck, christmas: christmasDeck as Deck };

function validDeck(): Deck {
  return Object.fromEntries(
    DECK_CATEGORIES.map((category) => [
      category,
      Array.from({ length: MAX_PLAYERS }, (_, i) => ({
        category,
        title: `${category} ${i}`,
        description: 'описание',
        ...(category === PERK_CATEGORY ? { action: 'add_status' as const } : {}),
      })),
    ])
  );
}

describe('колоды в репозитории', () => {
  for (const [id, deck] of Object.entries(decks)) {
    it(`«${id}» проходит проверку`, () => {
      expect(validateDeck(deck)).toEqual([]);
    });

    it(`«${id}»: у каждого перка задано действие`, () => {
      for (const perk of deck[PERK_CATEGORY]) expect(perk.action, perk.title).toBeTruthy();
    });
  }
});

describe('validateDeck', () => {
  it('принимает корректную колоду', () => {
    expect(validateDeck(validDeck())).toEqual([]);
  });

  it('находит пропущенную категорию и лишнюю', () => {
    const deck = validDeck();
    delete deck['Бункер'];
    deck['Призраки'] = [];
    const errors = validateDeck(deck);
    expect(errors).toContain('Нет карт в категории «Бункер»');
    expect(errors).toContain('Лишняя категория «Призраки»');
  });

  it('требует хотя бы по карте на игрока в характеристиках', () => {
    const deck = validDeck();
    deck['Хобби'] = deck['Хобби'].slice(0, 10);
    expect(validateDeck(deck).join()).toMatch(/«Хобби» 10 карт/);
  });

  it('находит повторы, пустые поля и чужую категорию', () => {
    const deck = validDeck();
    deck['Факт'][1].title = deck['Факт'][0].title;
    deck['Багаж'][0].description = ' ';
    deck['Угроза'][0].category = 'Бункер';
    const errors = validateDeck(deck).join('\n');
    expect(errors).toMatch(/повтор названия/);
    expect(errors).toMatch(/пустое описание/);
    expect(errors).toMatch(/не совпадает с разделом/);
  });

  it('проверяет действия перков', () => {
    const deck = validDeck();
    (deck[PERK_CATEGORY][0] as any).action = 'fly_away';
    deck[PERK_CATEGORY][1].action = 'reveal_card';
    deck[PERK_CATEGORY][1].actionCategory = 'Багаж';
    deck[PERK_CATEGORY][2].action = 'swap_cards';
    deck[PERK_CATEGORY][2].actionCategory = 'Угроза';
    deck['Профессия'][0].action = 'reroll_threat';
    const errors = validateDeck(deck).join('\n');
    expect(errors).toMatch(/неизвестное действие перка «fly_away»/);
    expect(errors).toMatch(/«reveal_card» не принимает категорию/);
    expect(errors).toMatch(/неизвестная категория действия «Угроза»/);
    expect(errors).toMatch(/у карты, которая не является перком/);
  });
});
