package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type AnalysisChange = model.AnalysisChange

type FoldMarksChange = model.FoldMarksChange

func ResetFoldMarks() FoldMarksChange {
	return model.ResetFoldMarks()
}

func ChangeFoldMarks(on bool) FoldMarksChange {
	return model.ChangeFoldMarks(on)
}

type TokenizerChange = model.TokenizerChange

type StopWordsChange = model.StopWordsChange

func ResetTokenizer() TokenizerChange {
	return model.ResetTokenizer()
}

func ChangeToRegisteredTokenizer(name string) TokenizerChange {
	return model.ChangeToRegisteredTokenizer(name)
}

func ResetStopWords() StopWordsChange {
	return model.ResetStopWords()
}

func ChangeToRegisteredStopWords(name string) StopWordsChange {
	return model.ChangeToRegisteredStopWords(name)
}

func ChangeToStopWordList(words ...string) StopWordsChange {
	return model.ChangeToStopWordList(words...)
}
