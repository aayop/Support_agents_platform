import importlib.util
import os

_path = os.path.join(os.path.dirname(__file__), "..", "prompts.py")
_spec = importlib.util.spec_from_file_location("app.agent.prompts_module", _path)
_module = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_module)

PROMPT_VERSION = _module.PROMPT_VERSION
ANALYSIS_SYSTEM = _module.ANALYSIS_SYSTEM
ANSWER_SYSTEM = _module.ANSWER_SYSTEM
analysis_messages = _module.analysis_messages
answer_messages = _module.answer_messages
parse_json = _module.parse_json
