/**
 * La regla del choque de horario entre audiencias (`choque-audiencias.ts`):
 * mismo día, inicios a menos de DURACION_AUDIENCIA_MINUTOS, y sin datos del
 * caso cuando quien programa no lo alcanza a ver.
 */

import {
  DURACION_AUDIENCIA_MINUTOS,
  detectarChoques,
  minutosDelDia,
  type CandidatoChoque,
} from '@/features/calendar/choque-audiencias';

// Las audiencias nuevas se guardan a mediodía UTC (parseDateOnly).
const dia = (ymd: string) => new Date(`${ymd}T12:00:00.000Z`);

function candidato(
  id: string,
  fecha: string,
  hora: string | null,
): CandidatoChoque {
  return {
    id,
    caseNumber: `INS-${id}`,
    debtorName: `Deudor ${id}`,
    hearingDate: dia(fecha),
    hearingTime: hora,
  };
}

const todosVisibles = () => true;

describe('minutosDelDia', () => {
  it.each([
    ['00:00', 0],
    ['09:30', 570],
    ['23:59', 1439],
  ])('%s → %i', (hora, minutos) => {
    expect(minutosDelDia(hora)).toBe(minutos);
  });

  it.each(['', '9:30', '24:00', '10:60', 'mañana', null, undefined])(
    '%p no es una hora',
    (hora) => {
      expect(minutosDelDia(hora)).toBeNull();
    },
  );
});

describe('detectarChoques', () => {
  it('la duración supuesta es de 60 minutos', () => {
    expect(DURACION_AUDIENCIA_MINUTOS).toBe(60);
  });

  it('dos audiencias que empiezan a menos de 60 minutos chocan, en cualquier orden', () => {
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: '10:00',
      candidatos: [
        candidato('a', '2099-11-20', '09:01'),
        candidato('b', '2099-11-20', '10:59'),
        candidato('c', '2099-11-20', '10:00'),
      ],
      esVisible: todosVisibles,
    });
    expect(choques.map((c) => c.hora)).toEqual(['09:01', '10:00', '10:59']);
  });

  it('a 60 minutos o más no chocan: una termina cuando empieza la otra', () => {
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: '10:00',
      candidatos: [
        candidato('a', '2099-11-20', '09:00'),
        candidato('b', '2099-11-20', '11:00'),
        candidato('c', '2099-11-20', '15:00'),
      ],
      esVisible: todosVisibles,
    });
    expect(choques).toEqual([]);
  });

  it('otro día, a la misma hora, no choca', () => {
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: '10:00',
      candidatos: [
        candidato('a', '2099-11-19', '10:00'),
        candidato('b', '2099-11-21', '10:00'),
      ],
      esVisible: todosVisibles,
    });
    expect(choques).toEqual([]);
  });

  it('una audiencia del mismo día sin hora registrada se avisa como posible choque', () => {
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: '10:00',
      candidatos: [
        candidato('a', '2099-11-20', null),
        candidato('b', '2099-11-20', '10:15'),
      ],
      esVisible: todosVisibles,
    });
    // Primero las que tienen hora; la sin hora al final.
    expect(choques.map((c) => c.hora)).toEqual(['10:15', null]);
  });

  it('con datos del caso solo si quien programa lo alcanza a ver', () => {
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: '10:00',
      candidatos: [
        candidato('visible', '2099-11-20', '10:10'),
        candidato('ajeno', '2099-11-20', '10:20'),
      ],
      esVisible: (c) => c.id === 'visible',
    });
    expect(choques).toEqual([
      {
        hora: '10:10',
        caso: { caseNumber: 'INS-visible', debtorName: 'Deudor visible' },
      },
      { hora: '10:20', caso: null },
    ]);
  });

  it('usa la audiencia vigente, no la primera que se fijó', () => {
    const reprogramada: CandidatoChoque = {
      ...candidato('a', '2099-11-25', '10:00'),
      firstHearingDate: dia('2099-11-20'),
      firstHearingTime: '10:00',
    };
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: '10:00',
      candidatos: [reprogramada],
      esVisible: todosVisibles,
    });
    expect(choques).toEqual([]);
  });

  it('una hora inválida no produce avisos', () => {
    const choques = detectarChoques({
      fecha: '2099-11-20',
      hora: 'tarde',
      candidatos: [candidato('a', '2099-11-20', '10:00')],
      esVisible: todosVisibles,
    });
    expect(choques).toEqual([]);
  });
});
