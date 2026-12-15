package engine

import "github.com/assetcorp/narsil/packages/go/engine/internal/model"

type Token = model.Token

type Tokenizer = model.Tokenizer

type StopWordSet = model.StopWordSet

func NewStopWordSet(words ...string) StopWordSet {
	return model.NewStopWordSet(words...)
}

type StopWordFunction = model.StopWordFunction

type StopWords = model.StopWords

func StopWordList(words ...string) StopWords {
	return model.StopWordList(words...)
}

func StopWordsFromSet(set StopWordSet) StopWords {
	return model.StopWordsFromSet(set)
}

func StopWordsFromFunction(function StopWordFunction) StopWords {
	return model.StopWordsFromFunction(function)
}

func NamedStopWords(name string) StopWords {
	return model.RegisteredStopWords(name)
}

type TokenizerSetting = model.TokenizerSetting

func UseTokenizer(tokenizer Tokenizer) TokenizerSetting {
	return model.CustomTokenizer(tokenizer)
}

func NamedTokenizer(name string) TokenizerSetting {
	return model.RegisteredTokenizer(name)
}

type SynonymRule = model.SynonymRule

func TwoWaySynonyms(words ...string) SynonymRule {
	return model.TwoWaySynonyms(words...)
}

func OneWaySynonyms(word string, synonyms ...string) SynonymRule {
	return model.OneWaySynonyms(word, synonyms...)
}

type EmbeddingPurpose = model.EmbeddingPurpose

const (
	EmbeddingForDocument = model.EmbeddingForDocument
	EmbeddingForQuery    = model.EmbeddingForQuery
)

type EmbeddingAdapter = model.EmbeddingAdapter

type VariableEmbeddingAdapter = model.VariableEmbeddingAdapter

// BatchEmbeddingAdapter embeds many texts in one call, which the engine uses
// for InsertBatch when an adapter offers it.
type BatchEmbeddingAdapter = model.BatchEmbeddingAdapter

type RerankAdapter = model.RerankAdapter

type AdapterShutdown = model.AdapterShutdown

type PersistenceAdapter = model.PersistenceAdapter

type FilesystemPersistenceAdapter = model.FilesystemPersistenceAdapter
