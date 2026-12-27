import type { NextFunction, Request, Response } from 'express'

// The page translates the messages of the server itself. Only names of new files and Windows dialogs need the language here.
// One person uses the program, so the language of the last request is enough.
let english = !/^(ru|uk|be)\b/i.test(Intl.DateTimeFormat().resolvedOptions().locale)
export const rememberLang = (req: Request, _res: Response, next: NextFunction) => {
  const given = req.headers['x-lang']
  if (given === 'ru' || given === 'en') english = given === 'en'
  next()
}
export const say = (russian: string, inEnglish: string) => (english ? inEnglish : russian)
