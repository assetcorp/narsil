package narsil

import (
	"bytes"
	"context"
	"fmt"
	"net/http"
	"time"
)

const (
	CapabilityAsyncImport     = "documents.import.async"
	CapabilityTaskCancel      = "tasks.cancel"
	CapabilityTaskFilter      = "tasks.filter"
	CapabilityRebuildAnalysis = "indexes.rebuildAnalysis"
	CapabilityChangeAnalysis  = "indexes.changeAnalysis"
	CapabilityIndexLifecycle  = "indexes.lifecycle"
	CapabilityDocumentExport  = "indexes.documentExport"
	CapabilitySynonyms        = "indexes.synonyms"
	CapabilityBM25Tuning      = "indexes.bm25"
)

const defaultTaskPollInterval = 250 * time.Millisecond

func (c *Client) Get(ctx context.Context, name, id string, params GetParams, options ...CallOption) (AnyDocument, error) {
	answer, err := c.Operations.Get(ctx, name, id, params, options...)
	if ErrorCode(err) == codeDocNotFound {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if answer.Document == nil {
		return AnyDocument{}, nil
	}
	return answer.Document, nil
}

func (c *Client) GetTask(ctx context.Context, id string, options ...CallOption) (*TaskRecord, error) {
	record, err := c.Operations.GetTask(ctx, id, options...)
	if ErrorCode(err) == codeTaskNotFound {
		return nil, nil
	}
	return record, err
}

func (c *Client) probe(ctx context.Context, path string, options []CallOption) (bool, error) {
	answer, err := c.transport.send(ctx, exchange{method: http.MethodGet, path: path}, options, false)
	if err != nil {
		return false, err
	}
	return answer.status == http.StatusOK, nil
}

func (c *Client) IsAlive(ctx context.Context, options ...CallOption) (bool, error) {
	return c.probe(ctx, "/livez", options)
}

func (c *Client) IsReady(ctx context.Context, options ...CallOption) (bool, error) {
	return c.probe(ctx, "/readyz", options)
}

func (c *Client) Supports(ctx context.Context, capability string, options ...CallOption) (bool, error) {
	c.capabilitiesMutex.Lock()
	defer c.capabilitiesMutex.Unlock()
	if c.capabilities == nil {
		answer, err := c.Capabilities(ctx, options...)
		if err != nil && ErrorCode(err) != codeNotFound {
			return false, err
		}
		known := map[string]bool{}
		if answer != nil {
			for _, name := range answer.Capabilities {
				known[name] = true
			}
		}
		c.capabilities = known
	}
	return c.capabilities[capability], nil
}

type WaitOptions struct {
	PollInterval time.Duration
	WaitTimeout  time.Duration
	OnProgress   func(*TaskRecord)
}

func progressKey(record *TaskRecord) string {
	if record.Progress == nil {
		return string(record.Status)
	}
	progress := record.Progress
	return fmt.Sprintf("%s:%v:%v:%v", record.Status, progress.BytesProcessed, progress.Indexed, progress.Failed)
}

func isTerminal(record *TaskRecord) bool {
	switch record.Status {
	case TaskStatusSucceeded, TaskStatusFailed, TaskStatusCancelled:
		return true
	}
	return false
}

func (c *Client) WaitForTask(ctx context.Context, taskID string, wait WaitOptions, options ...CallOption) (*TaskRecord, error) {
	if wait.PollInterval < 0 || wait.WaitTimeout < 0 {
		return nil, configInvalid("WaitOptions.PollInterval and WaitOptions.WaitTimeout take 0 or more")
	}
	interval := wait.PollInterval
	if interval == 0 {
		interval = defaultTaskPollInterval
	}
	started := time.Now()
	reported := ""
	for {
		record, err := c.GetTask(ctx, taskID, options...)
		if err != nil {
			return nil, err
		}
		if record == nil {
			return nil, newError(codeTaskNotFound,
				fmt.Sprintf("The server no longer holds task %q, so its outcome is unknown", taskID),
				map[string]any{"taskId": taskID}, nil)
		}
		if key := progressKey(record); key != reported {
			reported = key
			if wait.OnProgress != nil {
				wait.OnProgress(record)
			}
		}
		if isTerminal(record) {
			return record, nil
		}
		if wait.WaitTimeout > 0 && time.Since(started) >= wait.WaitTimeout {
			return nil, newError(CodeClientTaskTimeout,
				fmt.Sprintf("Task %q was still %s after %s, and it keeps running", taskID, record.Status, wait.WaitTimeout),
				map[string]any{"taskId": taskID, "waitTimeoutMs": wait.WaitTimeout.Milliseconds(), "status": string(record.Status)},
				nil)
		}
		timer := time.NewTimer(interval)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, translateFailure(ctx, ctx, ctx.Err(), "task "+taskID, 0).failure
		case <-timer.C:
		}
	}
}

func encodeNDJSON(documents []AnyDocument) ([]byte, error) {
	var buffer bytes.Buffer
	for position, document := range documents {
		line, err := encodeJSON(document)
		if err != nil {
			return nil, fmt.Errorf("narsil: document %d: %w", position, err)
		}
		if position > 0 {
			buffer.WriteByte('\n')
		}
		buffer.Write(line)
	}
	return buffer.Bytes(), nil
}

func (c *Client) ImportDocuments(ctx context.Context, name string, documents []AnyDocument, options ...CallOption) (*ImportResult, error) {
	payload, err := encodeNDJSON(documents)
	if err != nil {
		return nil, err
	}
	answer, err := c.ImportNDJSON(ctx, name, bytes.NewReader(payload), ImportNDJSONParams{}, options...)
	if err != nil {
		return nil, err
	}
	if answer.ImportResult == nil {
		return nil, invalidResponse("The server answered the import with a task where it should have finished the load", nil)
	}
	return answer.ImportResult, nil
}

func (c *Client) StartImport(ctx context.Context, name string, documents []AnyDocument, options ...CallOption) (*TaskRecord, error) {
	payload, err := encodeNDJSON(documents)
	if err != nil {
		return nil, err
	}
	answer, err := c.ImportNDJSON(ctx, name, bytes.NewReader(payload), ImportNDJSONParams{Async: Ptr("true")}, options...)
	if err != nil {
		return nil, err
	}
	if answer.TaskRecord == nil {
		return nil, invalidResponse("The server answered the import with a finished load where it should have started a task", nil)
	}
	return answer.TaskRecord, nil
}

func (c *Client) InsertBatch(ctx context.Context, name string, documents []AnyDocument, insertOptions *InsertOptions, options ...CallOption) (*BatchResponse, error) {
	return c.WriteBatch(ctx, name, BatchBody{Action: Ptr("insert"), Documents: documents, Options: insertOptions}, options...)
}

func (c *Client) UpdateBatch(ctx context.Context, name string, updates []BatchBodyUpdatesItem, insertOptions *InsertOptions, options ...CallOption) (*BatchResponse, error) {
	return c.WriteBatch(ctx, name, BatchBody{Action: Ptr("update"), Updates: updates, Options: insertOptions}, options...)
}

func (c *Client) RemoveBatch(ctx context.Context, name string, docIDs []string, insertOptions *InsertOptions, options ...CallOption) (*BatchResponse, error) {
	return c.WriteBatch(ctx, name, BatchBody{Action: Ptr("delete"), DocIDs: docIDs, Options: insertOptions}, options...)
}
